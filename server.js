const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const path = require("path");
const db = require("./db");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const JWT_SECRET = "change-me-later";
const onlineUsers = new Map(); 

app.use(express.json());
app.use(express.static("public"));

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, "public/uploads/"),
  filename: (req, file, cb) => cb(null, `file_${Date.now()}${path.extname(file.originalname)}`),
});
const upload = multer({ storage });

app.post("/api/upload-avatar", upload.single("avatar"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file" });
  const token = (req.headers.authorization || "").replace("Bearer ", "");
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const imageUrl = `/uploads/${req.file.filename}`;
    db.prepare("UPDATE users SET avatar = ? WHERE id = ?").run(imageUrl, decoded.id);
    res.json({ avatar: imageUrl });
  } catch { res.status(401).json({ error: "Unauthorized" }); }
});

app.post("/api/upload-chat-file", upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file" });
  res.json({ url: `/uploads/${req.file.filename}`, name: req.file.originalname });
});

app.post("/api/register", async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: "Missing fields" });
  try {
    const hash = await bcrypt.hash(password, 10);
    const info = db.prepare("INSERT INTO users (username, password) VALUES (?, ?)").run(username, hash);
    res.json({ id: info.lastInsertRowid, username });
  } catch (e) { res.status(400).json({ error: "Username taken" }); }
});

app.post("/api/login", async (req, res) => {
  const { username, password } = req.body;
  const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
  if (!user) return res.status(400).json({ error: "Invalid login" });
  const ok = await bcrypt.compare(password, user.password);
  if (!ok) return res.status(400).json({ error: "Invalid login" });
  const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET);
  res.json({ token, id: user.id, username: user.username, avatar: user.avatar });
});

app.post("/api/settings", async (req, res) => {
  const token = (req.headers.authorization || "").replace("Bearer ", "");
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const { newUsername, newPassword } = req.body;

    if (newUsername && newUsername !== decoded.username) {
      db.prepare("UPDATE users SET username = ? WHERE id = ?").run(newUsername, decoded.id);
    }
    if (newPassword) {
      const hash = await bcrypt.hash(newPassword, 10);
      db.prepare("UPDATE users SET password = ? WHERE id = ?").run(hash, decoded.id);
    }
    const updatedUser = db.prepare("SELECT * FROM users WHERE id = ?").get(decoded.id);
    const newToken = jwt.sign({ id: updatedUser.id, username: updatedUser.username }, JWT_SECRET);
    
    res.json({ success: true, token: newToken, username: updatedUser.username });
  } catch { res.status(400).json({ error: "Update failed. Username might be taken." }); }
});

function auth(req, res, next) {
  const token = (req.headers.authorization || "").replace("Bearer ", "");
  try { req.user = jwt.verify(token, JWT_SECRET); next(); } 
  catch { res.status(401).json({ error: "Unauthorized" }); }
}

app.get("/api/users/search", auth, (req, res) => {
  const q = `%${req.query.q || ""}%`;
  const rows = db.prepare("SELECT id, username, avatar, last_seen FROM users WHERE username LIKE ? AND id != ? LIMIT 20").all(q, req.user.id);
  res.json(rows.map((u) => ({ ...u, online: onlineUsers.has(u.id) })));
});

app.get("/api/users/all", auth, (req, res) => {
  const rows = db.prepare("SELECT id, username, avatar, last_seen FROM users WHERE id != ? LIMIT 50").all(req.user.id);
  res.json(rows.map((u) => ({ ...u, online: onlineUsers.has(u.id) })));
});

app.get("/api/chats", auth, (req, res) => {
  const myId = req.user.id;
  const rows = db.prepare(`
    SELECT u.id, u.username, u.avatar, u.last_seen,
      (SELECT text FROM messages WHERE (sender_id = u.id AND receiver_id = ?) OR (sender_id = ? AND receiver_id = u.id) ORDER BY created_at DESC LIMIT 1) as last_message,
      (SELECT created_at FROM messages WHERE (sender_id = u.id AND receiver_id = ?) OR (sender_id = ? AND receiver_id = u.id) ORDER BY created_at DESC LIMIT 1) as last_time
    FROM users u WHERE u.id != ? AND u.id IN (SELECT receiver_id FROM messages WHERE sender_id = ? UNION SELECT sender_id FROM messages WHERE receiver_id = ?) ORDER BY last_time DESC
  `).all(myId, myId, myId, myId, myId, myId, myId);
  res.json(rows.map((u) => ({ ...u, online: onlineUsers.has(u.id) })));
});

app.get("/api/messages/:otherId", auth, (req, res) => {
  const other = Number(req.params.otherId);
  const msgs = db.prepare(`SELECT * FROM messages WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?) ORDER BY created_at ASC`).all(req.user.id, other, other, req.user.id);
  res.json(msgs);
});

io.use((socket, next) => {
  const token = socket.handshake.auth.token;
  try { socket.user = jwt.verify(token, JWT_SECRET); next(); } 
  catch { next(new Error("auth failed")); }
});

// --- AI BRIDGE ---
async function askDeusAI(text) {
  try {
    // ⚠️ REPLACE THIS WITH YOUR ACTUAL RENDER URL
    const response = await fetch("https://deus-ai.onrender.com/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: text }),
    });
    const data = await response.json();
    return data.reply || "DEUS is thinking..."; 
  } catch (err) {
    console.error("AI Error:", err);
    return "⚠️ DEUS AI is offline right now.";
  }
}

io.on("connection", (socket) => {
  const userId = socket.user.id;
  const username = socket.user.username;
  onlineUsers.set(userId, socket.id);
  socket.join(`user:${userId}`);
  io.emit("user_status", { userId, online: true });

  socket.on("call_user", ({ to, offer, isVideo }) => { io.to(`user:${to}`).emit("incoming_call", { from: userId, callerName: username, offer, isVideo }); });
  socket.on("answer_call", ({ to, answer }) => { io.to(`user:${to}`).emit("call_answered", { from: userId, answer }); });
  socket.on("ice_candidate", ({ to, candidate }) => { io.to(`user:${to}`).emit("ice_candidate", { from: userId, candidate }); });
  socket.on("reject_call", ({ to }) => { io.to(`user:${to}`).emit("call_rejected", { from: userId }); });
  socket.on("end_call", ({ to }) => { io.to(`user:${to}`).emit("call_ended", { from: userId }); });

  socket.on("send_message", async ({ to, text, fileUrl, fileName }) => {
    if (!to || (!text && !fileUrl)) return;
    const now = Date.now();
    
    const info = db.prepare("INSERT INTO messages (sender_id, receiver_id, text, created_at) VALUES (?, ?, ?, ?)").run(userId, to, text || "", now);
    const msg = { id: info.lastInsertRowid, sender_id: userId, receiver_id: to, text: text || "", fileUrl: fileUrl, fileName: fileName, created_at: now, is_read: 0 };
    
    io.to(`user:${to}`).emit("receive_message", msg);
    socket.emit("message_sent", msg);

    // AI TRIGGER
    const receiver = db.prepare("SELECT username FROM users WHERE id = ?").get(to);
    if (receiver && receiver.username === "DEUS" && text) {
      const aiReplyText = await askDeusAI(text);
      const aiNow = Date.now();
      const aiInfo = db.prepare("INSERT INTO messages (sender_id, receiver_id, text, created_at) VALUES (?, ?, ?, ?)").run(to, userId, aiReplyText, aiNow);
      const aiMsg = { id: aiInfo.lastInsertRowid, sender_id: to, receiver_id: userId, text: aiReplyText, created_at: aiNow, is_read: 0 };
      socket.emit("receive_message", aiMsg);
    }
  });

  socket.on("disconnect", () => {
    onlineUsers.delete(userId);
    db.prepare("UPDATE users SET last_seen = ? WHERE id = ?").run(Date.now(), userId);
    io.emit("user_status", { userId, online: false });
  });
});

const aiUser = db.prepare("SELECT * FROM users WHERE username = 'DEUS'").get();
if (!aiUser) {
  const hash = bcrypt.hashSync("deus_ai_password", 10);
  db.prepare("INSERT INTO users (username, password) VALUES ('DEUS', ?)").run(hash);
}

server.listen(3000, () => console.log("Server → http://localhost:3000"));