const path = require("path");
const express = require("express");
const http = require("http");
const fs = require("fs");
const WebSocket = require("ws");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// ✅ DEPLOYMENT READY PORT
const port = process.env.PORT || 3000;
const MAX_ROOM_MEMBERS = 5;

// ---------------- DATA STRUCTURES ----------------

// Map<RoomId, { history: [], members: Set<WebSocket> }>
const rooms = new Map();

// Map<Username, Set<RoomId>>
const userJoinedRooms = new Map();

// ---------------- ENSURE UPLOAD FOLDER EXISTS ----------------
const uploadDir = path.join(__dirname, "uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir);
}

// ---------------- EXPRESS CONFIG ----------------

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "public")));
app.use(express.static(uploadDir));

// ---------------- ROUTES ----------------

app.get("/", (req, res) => {
  res.render("login");
});

app.get("/dashboard", (req, res) => {
  const username = req.query.username;
  if (!username) return res.redirect("/");

  const userRooms = userJoinedRooms.get(username) || new Set();
  res.render("dashboard", {
    username,
    rooms: Array.from(userRooms),
  });
});

app.post("/join", (req, res) => {
  const { username, roomId } = req.body;
  if (!username || !roomId) return res.redirect("/");

  if (!userJoinedRooms.has(username)) {
    userJoinedRooms.set(username, new Set());
  }

  userJoinedRooms.get(username).add(roomId);

  if (!rooms.has(roomId)) {
    rooms.set(roomId, { history: [], members: new Set() });
  }

  res.redirect(`/room/${roomId}?username=${encodeURIComponent(username)}`);
});

app.get("/room/:roomId", (req, res) => {
  const { roomId } = req.params;
  const { username } = req.query;

  if (!username) return res.redirect("/");

  if (!rooms.has(roomId)) {
    rooms.set(roomId, { history: [], members: new Set() });
  }

  const room = rooms.get(roomId);

  res.render("room", {
    roomId,
    username,
    history: room.history,
  });
});

// ---------------- WEBSOCKET HELPERS ----------------

function broadcastToRoom(roomId, data) {
  const room = rooms.get(roomId);
  if (!room) return;

  room.members.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify(data));
    }
  });
}

function broadcastRoomMembers(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;

  const usernames = Array.from(room.members).map(ws => ws.username);
  const unique = [...new Set(usernames)];

  broadcastToRoom(roomId, {
    type: "room-members",
    members: unique,
  });
}

// ---------------- WEBSOCKET ----------------

wss.on("connection", (ws, req) => {
  const urlParams = new URLSearchParams(req.url.split("?")[1]);
  const username = urlParams.get("username");

  if (!username) {
    ws.close();
    return;
  }

  ws.id = crypto.randomUUID();
  ws.username = username;
  ws.currentRoom = null;

  console.log(`User ${username} connected`);

  ws.on("message", (messageRaw) => {
    let data;
    try {
      data = JSON.parse(messageRaw);
    } catch {
      return;
    }

    switch (data.type) {

      // ---------------- JOIN ROOM ----------------
      case "join": {
        const roomId = data.room;
        if (!roomId) return;

        if (!rooms.has(roomId)) {
          rooms.set(roomId, { history: [], members: new Set() });
        }

        const room = rooms.get(roomId);

        const existingUsers = new Set(
          Array.from(room.members).map(ws => ws.username)
        );

        if (!existingUsers.has(username) && existingUsers.size >= MAX_ROOM_MEMBERS) {
          ws.send(JSON.stringify({
            type: "room_full",
            message: "Room is full (Max 5 users allowed)"
          }));
          return;
        }

        ws.currentRoom = roomId;
        room.members.add(ws);

        broadcastRoomMembers(roomId);
        break;
      }

      // ---------------- TEXT MESSAGE ----------------
      case "message": {
        if (!ws.currentRoom) return;
        if (!data.message || data.message.length > 2000) return;

        const room = rooms.get(ws.currentRoom);

        const item = {
          id: crypto.randomUUID(),
          type: "text",
          sender: username,
          content: data.message,
          timestamp: Date.now(),
          comments: []
        };

        room.history.push(item);

        broadcastToRoom(ws.currentRoom, {
          type: "new_item",
          item
        });
        break;
      }

      // ---------------- IMAGE UPLOAD ----------------
      case "upload": {
        if (!ws.currentRoom) return;

        const { filename, fileData } = data;
        if (!fileData || !filename) return;

        const base64Data = fileData.replace(/^data:image\/\w+;base64,/, "");

        // ✅ 5MB LIMIT
        const fileSize = Buffer.byteLength(base64Data, "base64");
        if (fileSize > 5 * 1024 * 1024) {
          ws.send(JSON.stringify({
            type: "error",
            message: "File too large. Maximum 5MB allowed."
          }));
          return;
        }

        // ✅ ALLOW ONLY IMAGE TYPES
        const allowedExtensions = [".png", ".jpg", ".jpeg", ".gif", ".webp"];
        const ext = path.extname(filename).toLowerCase();

        if (!allowedExtensions.includes(ext)) {
          ws.send(JSON.stringify({
            type: "error",
            message: "Invalid file type. Only images allowed."
          }));
          return;
        }

        const safeName = Date.now() + "-" + crypto.randomUUID() + ext;
        const filePath = path.join(uploadDir, safeName);

        fs.writeFile(filePath, base64Data, "base64", (err) => {
          if (err) {
            console.error("File save error:", err);
            return;
          }

          const item = {
            id: crypto.randomUUID(),
            type: "image",
            sender: username,
            content: `/${safeName}`,
            timestamp: Date.now(),
            comments: []
          };

          rooms.get(ws.currentRoom).history.push(item);

          broadcastToRoom(ws.currentRoom, {
            type: "new_item",
            item
          });
        });

        break;
      }

      // ---------------- COMMENT ----------------
      case "comment": {
        if (!ws.currentRoom) return;
        if (!data.commentText || data.commentText.length > 1000) return;

        const room = rooms.get(ws.currentRoom);
        const item = room.history.find(i => i.id === data.itemId);
        if (!item) return;

        const newComment = {
          sender: username,
          text: data.commentText,
          timestamp: Date.now()
        };

        item.comments.push(newComment);

        broadcastToRoom(ws.currentRoom, {
          type: "comment_update",
          itemId: data.itemId,
          comment: newComment
        });

        break;
      }
    }
  });

  ws.on("close", () => {
    if (ws.currentRoom && rooms.has(ws.currentRoom)) {
      const room = rooms.get(ws.currentRoom);
      room.members.delete(ws);

      broadcastRoomMembers(ws.currentRoom);

      if (room.members.size === 0) {
        rooms.delete(ws.currentRoom);
        console.log(`Room ${ws.currentRoom} deleted (empty)`);
      }
    }

    console.log(`${username} disconnected`);
  });
});

// ---------------- START SERVER ----------------

server.listen(port, () => {
  console.log(`Server running on port ${port}`);
});
