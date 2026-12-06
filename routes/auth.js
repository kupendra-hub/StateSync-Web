const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const db = require("../config/db");
const authenticate = require("../middleware/auth");

const router = express.Router();


// REGISTER USER

router.post("/register", async (req, res) => {
    try {
        const name = String(req.body.name || "").trim();

        const email = String(req.body.email || "")
            .trim().toLowerCase();

        const password = req.body.password;

        if (
            !name ||
            name.length > 100 ||
            email.length > 150 ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
            typeof password !== "string" ||
            password.length < 8 ||
            Buffer.byteLength(password, "utf8") > 72
        ) {
            return res.status(400).json({
                message: "Enter valid details and a password of at least 8 characters"
            });
        }

        const passwordHash = await bcrypt.hash(password, 12);

        await db.execute(
            "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)",
            [name, email, passwordHash]
        );

        res.status(201).json({
            message: "Registration successful"
        });

    } catch (error) {
        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                message: "Email already registered"
            });
        }

        console.error(error);

        res.status(500).json({
            message: "Registration failed"
        });
    }
});


// LOGIN USER

router.post("/login", async (req, res) => {
    try {
        const email = String(req.body.email || "")
            .trim().toLowerCase();

        const password = req.body.password;

        if (typeof password !== "string") {
            return res.status(400).json({
                message: "Password is required"
            });
        }

        const [users] = await db.execute(
            "SELECT * FROM users WHERE email = ?",
            [email]
        );

        if (users.length === 0) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        const user = users[0];

        const validPassword = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!validPassword) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        const token = jwt.sign(
            {
                id: user.id,
                name: user.name
            },
            process.env.JWT_SECRET,
            {
                algorithm: "HS256",
                expiresIn: "1d"
            }
        );

        res.json({
            message: "Login successful",
            token: token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email
            }
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Login failed"
        });
    }
});


// CURRENT USER

router.get("/me", authenticate, async (req, res) => {
    try {
        const [users] = await db.execute(
            "SELECT id, name, email FROM users WHERE id = ?",
            [req.user.id]
        );

        if (users.length === 0) {
            return res.status(401).json({
                message: "User not found"
            });
        }

        res.json(users[0]);

    } catch (error) {
        res.status(500).json({
            message: "Unable to retrieve user"
        });
    }
});

module.exports = router;