const express = require("express");
const db = require("../config/db");
const authenticate = require("../middleware/auth");

const router = express.Router();

router.use(authenticate);


// GET LAST ACTIVE SESSION

router.get("/", async (req, res) => {
    try {
        const [rows] = await db.execute(
            "SELECT workspace_id, current_page, updated_at FROM user_sessions WHERE user_id = ?",
            [req.user.id]
        );

        res.json(rows[0] || {
            workspace_id: null,
            current_page: "home"
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Unable to retrieve session"
        });
    }
});


// SAVE LAST ACTIVE SESSION

router.put("/", async (req, res) => {
    try {
        const workspaceId = req.body.workspaceId;

        const page = req.body.page;

        if (!["home", "editor"].includes(page)) {
            return res.status(400).json({
                message: "Invalid navigation page"
            });
        }

        if (workspaceId !== null) {
            if (
                !Number.isInteger(workspaceId) ||
                workspaceId < 1
            ) {
                return res.status(400).json({
                    message: "Invalid workspace ID"
                });
            }

            const [rows] = await db.execute(
                "SELECT id FROM workspaces WHERE id = ? AND user_id = ?",
                [workspaceId, req.user.id]
            );

            if (!rows.length) {
                return res.status(404).json({
                    message: "Workspace not found"
                });
            }
        }

        if (page === "editor" && workspaceId === null) {
            return res.status(400).json({
                message: "Editor requires a workspace"
            });
        }

        await db.execute(
            "INSERT INTO user_sessions (user_id, workspace_id, current_page) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE workspace_id = ?, current_page = ?",
            [
                req.user.id,
                workspaceId,
                page,
                workspaceId,
                page
            ]
        );

        res.json({
            message: "Session state saved"
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Unable to save session"
        });
    }
});

module.exports = router;