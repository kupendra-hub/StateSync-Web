require("dotenv").config();

const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");

const db = require("./config/db");

const configureSocket = require("./config/socket");

const authRoutes = require("./routes/auth");
const workspaceRoutes = require("./routes/workspaces");
const sessionRoutes = require("./routes/sessions");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.set("io", io);

app.use(express.json({ limit: "1mb" }));

app.use(express.static(
    path.join(__dirname, "public")
));


// API ROUTES

app.use("/api/auth", authRoutes);

app.use("/api/workspaces", workspaceRoutes);

app.use("/api/session", sessionRoutes);


// HEALTH CHECK

app.get("/api/health", async (req, res) => {
    try {
        await db.query("SELECT 1");

        res.json({
            success: true,
            message: "StateSync Day 3 API is working",
            database: "Connected",
            realtime: "Enabled"
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            database: "Disconnected"
        });
    }
});


// SOCKET CONFIGURATION

configureSocket(io);


// START SERVER

const PORT = Number(process.env.PORT || 5001);

server.on("error", (error) => {
    console.error("Server error:", error.message);
    process.exit(1);
});

async function startServer() {
    try {
        if (!process.env.JWT_SECRET) {
            throw new Error("JWT_SECRET is missing");
        }

        await db.query("SELECT 1");

        console.log("MySQL Database Connected");

        server.listen(PORT, "0.0.0.0", () => {
            console.log("Real-time Sync Enabled");

            console.log(
                "StateSync running at http://localhost:" + PORT
            );
        });

    } catch (error) {
        console.error(error.message);

        process.exit(1);
    }
}

startServer();