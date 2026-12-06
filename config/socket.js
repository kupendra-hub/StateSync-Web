const jwt = require("jsonwebtoken");
const db = require("./db");

function configureSocket(io) {
    io.use(async (socket, next) => {
        try {
            const token = socket.handshake.auth.token;

            if (!token) {
                return next(new Error("Authentication required"));
            }

            const user = jwt.verify(
                token,
                process.env.JWT_SECRET,
                { algorithms: ["HS256"] }
            );

            const [rows] = await db.execute(
                "SELECT id FROM users WHERE id = ?",
                [user.id]
            );

            if (!rows.length) {
                return next(new Error("User not found"));
            }

            socket.user = user;

            next();

        } catch (error) {
            next(new Error("Invalid session"));
        }
    });

    io.on("connection", async (socket) => {
        const room = "user_" + socket.user.id;

        await socket.join(room);

        console.log(
            "Authenticated device connected:",
            socket.id
        );

        const expiryTimer = setTimeout(() => {
            socket.disconnect(true);
        }, Math.max(0, socket.user.exp * 1000 - Date.now()));

        async function updateDeviceCount() {
            const devices = await io.in(room).fetchSockets();

            io.to(room).emit("device-count", devices.length);
        }

        await updateDeviceCount();

        socket.on("disconnect", () => {
            clearTimeout(expiryTimer);

            console.log(
                "Device disconnected:",
                socket.id
            );

            updateDeviceCount().catch(console.error);
        });
    });
}

module.exports = configureSocket;