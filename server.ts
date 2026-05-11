import express from "express";
import { createServer as createViteServer } from "vite";
import http from "http";
import { Server } from "socket.io";
import path from "path";

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: "*" }
  });
  
  const PORT = 3000;

  // In-memory store for remote game rooms
  const rooms = new Map();

  io.on("connection", (socket) => {
    console.log("Client connected:", socket.id);

    socket.on("createRoom", (roomId, initialState, callback) => {
      rooms.set(roomId, {
        ...initialState,
        id: roomId,
        createdAt: Date.now()
      });
      socket.join(roomId);
      if (typeof callback === "function") callback({ success: true });
    });

    socket.on("joinRoom", (roomId, callback) => {
      const room = rooms.get(roomId);
      if (room) {
        socket.join(roomId);
        if (typeof callback === "function") callback({ success: true, room });
      } else {
        if (typeof callback === "function") callback({ success: false, error: "Room not found" });
      }
    });

    socket.on("updateRoom", (roomId, updates) => {
      const room = rooms.get(roomId);
      if (room) {
        const updatedRoom = { ...room, ...updates, lastUpdated: Date.now() };
        rooms.set(roomId, updatedRoom);
        // Broadcast the update to EVERYONE in the room EXCEPT the sender (handled conditionally by frontend)
        // Actually, returning full room state to everyone is easiest to keep in sync.
        io.to(roomId).emit("roomUpdated", updatedRoom);
      }
    });

    socket.on("syncRoom", (roomId) => {
      const room = rooms.get(roomId);
      if (room) {
        socket.emit("roomUpdated", room);
      }
    });

    socket.on("disconnect", () => {
      console.log("Client disconnected:", socket.id);
    });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      root: process.cwd(), // <-- 加上这一行明确声明根目录
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    // Note: express version installed is 4.x, app.get('*', ...) is fine
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
