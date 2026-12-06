const express = require('express');

const dbModule = require('../config/db');

const rawDb = dbModule.pool || dbModule;

const db = typeof rawDb.promise === "function"
    ? rawDb.promise()
    : rawDb;

const authModule = require('../middleware/auth');

const auth = typeof authModule === 'function'
    ? authModule
    : (
        authModule.auth ||
        authModule.authenticateToken ||
        authModule.verifyToken ||
        authModule.authenticate ||
        authModule.authMiddleware
    );

const router = express.Router();

router.use(auth);


// ======================================
// 1. SOCKET.IO ROOM
// ======================================

const room = req => 'user_' + req.user.id;

function emit(req, event, data) {

    req.app.get('io')
        ?.to(room(req))
        .emit(event, data);
}


// ======================================
// 2. INITIAL WORKSPACE STATE
// ======================================

function initialState(title) {

    return {

        title: title,

        content: '',

        selectedComponent: 'Revenue Chart',

        workflowStage: '1',

        calculation: {

            amount: '0',

            quantity: '1'
        },

        formData: {

            name: '',

            email: '',

            course: ''
        },

        uiState: {

            scrollY: 0,

            cursorStart: 0,

            cursorEnd: 0,

            page: 'editor'
        },

        updatedAt: new Date().toISOString()
    };
}


// ======================================
// 3. ERROR HANDLING
// ======================================

function error(res, e) {

    console.error(e);

    res.status(500).json({

        message: 'Database request failed'
    });
}


// ======================================
// 4. GET ALL WORKSPACES
// ======================================

router.get('/', async (req, res) => {

    try {

        const [rows] = await db.query(

            'SELECT id, title, type, version, created_at, updated_at FROM workspaces WHERE user_id = ? ORDER BY updated_at DESC, id DESC',

            [req.user.id]
        );

        res.json(rows);

    } catch (e) {

        error(res, e);
    }
});


// ======================================
// 5. CREATE NEW WORKSPACE
// ======================================

router.post('/', async (req, res) => {

    const title = typeof req.body.title === 'string'

        ? req.body.title.trim()

        : '';

    const type = req.body.type;

    if (

        !title ||

        title.length > 150 ||

        !['document', 'dashboard', 'form'].includes(type)

    ) {

        return res.status(400).json({

            message: 'Invalid title or workspace type'
        });
    }

    let conn;

    try {

        conn = await db.getConnection();

        await conn.beginTransaction();

        const state = JSON.stringify(

            initialState(title)
        );

        const [result] = await conn.query(

            'INSERT INTO workspaces (user_id, title, type, state_data, version) VALUES (?, ?, ?, ?, 1)',

            [
                req.user.id,
                title,
                type,
                state
            ]
        );

        await conn.query(

            'INSERT INTO state_history (workspace_id, state_data, version) VALUES (?, ?, 1)',

            [
                result.insertId,
                state
            ]
        );

        await conn.commit();

        emit(

            req,

            'workspace-list-changed',

            {
                id: result.insertId
            }
        );

        res.status(201).json({

            id: result.insertId,

            version: 1
        });

    } catch (e) {

        if (conn) {

            await conn.rollback().catch(() => {});
        }

        error(res, e);

    } finally {

        conn?.release();
    }
});


// ======================================
// 6. GET VERSION HISTORY
// ======================================

router.get('/:id/history', async (req, res) => {

    try {

        const [owned] = await db.query(

            'SELECT id FROM workspaces WHERE id = ? AND user_id = ?',

            [
                req.params.id,
                req.user.id
            ]
        );

        if (!owned.length) {

            return res.status(404).json({

                message: 'Workspace not found'
            });
        }

        const [rows] = await db.query(

            'SELECT h.version, h.state_data, h.created_at FROM state_history h JOIN workspaces w ON w.id = h.workspace_id WHERE h.workspace_id = ? AND w.user_id = ? ORDER BY h.version DESC, h.id DESC LIMIT 100',

            [
                req.params.id,
                req.user.id
            ]
        );

        res.json(rows);

    } catch (e) {

        error(res, e);
    }
});


// ======================================
// 7. GET SINGLE WORKSPACE
// ======================================

router.get('/:id', async (req, res) => {

    try {

        const [rows] = await db.query(

            'SELECT * FROM workspaces WHERE id = ? AND user_id = ?',

            [
                req.params.id,
                req.user.id
            ]
        );

        if (!rows.length) {

            return res.status(404).json({

                message: 'Workspace not found'
            });
        }

        res.json(rows[0]);

    } catch (e) {

        error(res, e);
    }
});


// ======================================
// 8. UPDATE WORKSPACE STATE
// ======================================

router.put('/:id', async (req, res) => {

    const title = typeof req.body.title === 'string'

        ? req.body.title.trim()

        : '';

    const { state, version } = req.body;

    if (

        !title ||

        title.length > 150 ||

        !state ||

        typeof state !== 'object' ||

        Array.isArray(state) ||

        !Number.isSafeInteger(version) ||

        version < 1

    ) {

        return res.status(400).json({

            message: 'Invalid state, title or version'
        });
    }

    const data = JSON.stringify({

        ...state,

        title: title
    });

    let conn;

    try {

        conn = await db.getConnection();

        await conn.beginTransaction();


        // Lock the current workspace version

        const [rows] = await conn.query(

            'SELECT version FROM workspaces WHERE id = ? AND user_id = ? FOR UPDATE',

            [
                req.params.id,
                req.user.id
            ]
        );


        // Verify workspace ownership

        if (!rows.length) {

            await conn.rollback();

            return res.status(404).json({

                message: 'Workspace not found'
            });
        }


        // Detect synchronization conflict

        if (Number(rows[0].version) !== version) {

            await conn.rollback();

            return res.status(409).json({

                message: 'Version conflict',

                version: Number(rows[0].version)
            });
        }


        // Generate next version

        const next = version + 1;


        // Update current workspace

        await conn.query(

            'UPDATE workspaces SET title = ?, state_data = ?, version = ? WHERE id = ? AND user_id = ?',

            [
                title,
                data,
                next,
                req.params.id,
                req.user.id
            ]
        );


        // Preserve historical state

        await conn.query(

            'INSERT INTO state_history (workspace_id, state_data, version) VALUES (?, ?, ?)',

            [
                req.params.id,
                data,
                next
            ]
        );


        // Commit both database operations

        await conn.commit();


        // Notify connected devices

        emit(

            req,

            'workspace-updated',

            {

                id: Number(req.params.id),

                version: next
            }
        );


        // Send success response

        res.json({

            message: 'State saved',

            version: next
        });

    } catch (e) {

        if (conn) {

            await conn.rollback().catch(() => {});
        }

        error(res, e);

    } finally {

        conn?.release();
    }
});


// ======================================
// 9. DELETE WORKSPACE
// ======================================

router.delete('/:id', async (req, res) => {

    try {

        const [result] = await db.query(

            'DELETE FROM workspaces WHERE id = ? AND user_id = ?',

            [
                req.params.id,
                req.user.id
            ]
        );

        if (!result.affectedRows) {

            return res.status(404).json({

                message: 'Workspace not found'
            });
        }


        // Notify other connected devices

        emit(

            req,

            'workspace-deleted',

            {

                id: Number(req.params.id)
            }
        );

        res.json({

            message: 'Workspace deleted'
        });

    } catch (e) {

        error(res, e);
    }
});


// ======================================
// 10. EXPORT ROUTER
// ======================================

module.exports = router;