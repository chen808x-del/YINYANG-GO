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
        // Deep clone to safely mutate nested properties
        const updatedRoom = JSON.parse(JSON.stringify(room));
        updatedRoom.lastUpdated = Date.now();
        
        // Handle dot-notation updates (e.g. "playerSelections.black")
        for (const [key, value] of Object.entries(updates)) {
          if (key.includes('.')) {
            const parts = key.split('.');
            let current = updatedRoom;
            for (let i = 0; i < parts.length - 1; i++) {
              if (!current[parts[i]]) current[parts[i]] = {};
              current = current[parts[i]];
            }
            current[parts[parts.length - 1]] = value;
          } else {
            updatedRoom[key] = value;
          }
        }
        
        rooms.set(roomId, updatedRoom);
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
      root: process.cwd(),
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
