const token = localStorage.getItem("token");
let me = JSON.parse(localStorage.getItem("me") || "null");
if (!token || !me) location.href = "/index.html";

document.getElementById("me-name").textContent = "🟢 " + me.username;

const myAvatarImg = document.getElementById("my-avatar");
if (me.avatar) myAvatarImg.src = me.avatar;
else myAvatarImg.src = `https://ui-avatars.com/api/?name=${me.username}&background=random`;

const socket = io({ auth: { token } });
let currentUser = null;
const onlineMap = new Map(); 
const unread = new Map();

socket.on("user_status", ({ userId, online }) => {
  onlineMap.set(userId, online);
  updateDots();
});

function toggleSidebar() { document.getElementById("sidebar").classList.toggle("hidden"); }
function openSettings() { document.getElementById("settings-modal").style.display = "flex"; }
function closeSettings() { document.getElementById("settings-modal").style.display = "none"; }

async function saveSettings() {
  const newUsername = document.getElementById("new-username").value.trim();
  const newPassword = document.getElementById("new-password").value;
  const err = document.getElementById("settings-err");

  if (!newUsername && !newPassword) return closeSettings();

  const r = await fetch("/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ newUsername, newPassword })
  });
  const data = await r.json();
  
  if (data.success) {
    localStorage.setItem("token", data.token);
    me.username = data.username;
    localStorage.setItem("me", JSON.stringify(me));
    document.getElementById("me-name").textContent = "🟢 " + me.username;
    closeSettings();
    alert("Settings saved! If you changed your username, please log out and log back in.");
  } else {
    err.textContent = data.error;
  }
}

async function uploadAvatar(e) {
  const file = e.target.files[0];
  if (!file) return;
  const formData = new FormData();
  formData.append("avatar", file);
  
  const r = await fetch("/api/upload-avatar", {
    method: "POST", headers: { Authorization: `Bearer ${token}` }, body: formData
  });
  const data = await r.json();
  if (data.avatar) {
    document.getElementById("my-avatar").src = data.avatar;
    me.avatar = data.avatar;
    localStorage.setItem("me", JSON.stringify(me));
  }
}

async function uploadChatFile(e) {
  const file = e.target.files[0];
  if (!file || !currentUser) return;
  
  const formData = new FormData();
  formData.append("file", file);
  
  const r = await fetch("/api/upload-chat-file", { method: "POST", body: formData });
  const data = await r.json();
  
  if (data.url) {
    socket.emit("send_message", { to: currentUser.id, text: "", fileUrl: data.url, fileName: data.name });
  }
  e.target.value = ""; 
}

let mediaRecorder;
let audioChunks = [];

async function toggleRecording() {
  const btn = document.getElementById("record-btn");
  
  if (mediaRecorder && mediaRecorder.state === "recording") {
    mediaRecorder.stop();
    btn.style.color = "white";
    btn.textContent = "🎤";
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    mediaRecorder = new MediaRecorder(stream);
    
    mediaRecorder.ondataavailable = (event) => { audioChunks.push(event.data); };
    
    mediaRecorder.onstop = async () => {
      const audioBlob = new Blob(audioChunks, { type: "audio/webm" });
      audioChunks = [];
      
      const formData = new FormData();
      formData.append("file", audioBlob, "voice_note.webm");
      
      const r = await fetch("/api/upload-chat-file", { method: "POST", body: formData });
      const data = await r.json();
      
      if (data.url) {
        socket.emit("send_message", { to: currentUser.id, text: "", fileUrl: data.url, fileName: "Voice Note" });
      }
    };

    mediaRecorder.start();
    btn.style.color = "#ef4444";
    btn.textContent = "⏹️";
  } catch (err) {
    alert("Microphone access denied or not available.");
  }
}

async function loadInbox() {
  const r = await fetch(`/api/chats`, { headers: { Authorization: `Bearer ${token}` } });
  const chats = await r.json();
  const ul = document.getElementById("inbox-list");
  ul.innerHTML = "";
  
  chats.forEach((u) => {
    onlineMap.set(u.id, u.online);
    ul.appendChild(createUserRow(u, u.last_message || ""));
  });
}

async function loadDiscover() {
  const r = await fetch(`/api/users/all`, { headers: { Authorization: `Bearer ${token}` } });
  const users = await r.json();
  const ul = document.getElementById("discover-list");
  ul.innerHTML = "";
  
  users.forEach((u) => {
    onlineMap.set(u.id, u.online);
    ul.appendChild(createUserRow(u, "Say hi!"));
  });

  document.getElementById("discover-container").style.display = "block";
  document.getElementById("inbox-container").style.display = "none";
  document.getElementById("search-results-container").style.display = "none";
}

async function doSearch() {
  const q = document.getElementById("search").value.trim();
  const searchResults = document.getElementById("search-results");
  const searchContainer = document.getElementById("search-results-container");
  const inboxContainer = document.getElementById("inbox-container");
  const discoverContainer = document.getElementById("discover-container");

  if (!q) {
    searchContainer.style.display = "none";
    inboxContainer.style.display = "block";
    discoverContainer.style.display = "none";
    return;
  }

  const r = await fetch(`/api/users/search?q=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${token}` } });
  const users = await r.json();
  
  searchResults.innerHTML = "";
  users.forEach((u) => {
    onlineMap.set(u.id, u.online);
    searchResults.appendChild(createUserRow(u, ""));
  });

  searchContainer.style.display = "block";
  inboxContainer.style.display = "none";
  discoverContainer.style.display = "none";
}

function createUserRow(u, subtitle = "") {
  const li = document.createElement("li");
  li.dataset.id = u.id;
  li.className = "user-row";
  const imgSrc = u.avatar || `https://ui-avatars.com/api/?name=${u.username}&background=random`;
  
  li.innerHTML = `
    <img src="${imgSrc}" class="list-avatar" />
    <div style="flex: 1; overflow: hidden;">
      <div style="display: flex; justify-content: space-between; align-items: center;">
        <span class="uname">${u.username}</span>
        <span class="dot ${u.online ? "online" : "offline"}" id="dot-${u.id}" style="margin-right: 0;"></span>
      </div>
      <div class="subtitle">${subtitle || "📎 Attachment"}</div>
    </div>
    <span class="badge" id="badge-${u.id}"></span>
  `;
  
  li.onclick = () => openChat(u);
  renderBadge(u.id);
  return li;
}

function renderBadge(userId) {
  const badge = document.getElementById(`badge-${userId}`);
  if (!badge) return;
  const n = unread.get(userId) || 0;
  badge.textContent = n > 0 ? n : "";
  badge.style.display = n > 0 ? "inline-block" : "none";
}

function updateDots() {
  document.querySelectorAll(".user-row").forEach((li) => {
    const id = Number(li.dataset.id);
    const dot = document.getElementById(`dot-${id}`);
    if (dot) dot.className = "dot " + (onlineMap.get(id) ? "online" : "offline");
  });
  if (currentUser) {
    document.getElementById("chat-header").textContent = currentUser.username + (onlineMap.get(currentUser.id) ? " 🟢" : " ⚪");
  }
}

async function openChat(user) {
  currentUser = user;
  unread.set(user.id, 0);
  renderBadge(user.id);
  updateDots();

  document.getElementById("search").value = "";
  document.getElementById("search-results-container").style.display = "none";
  document.getElementById("discover-container").style.display = "none";
  document.getElementById("inbox-container").style.display = "block";

  const r = await fetch(`/api/messages/${user.id}`, { headers: { Authorization: `Bearer ${token}` } });
  const msgs = await r.json();
  const box = document.getElementById("messages");
  box.innerHTML = "";
  msgs.forEach(addMessage);
}

function addMessage(m) {
  const box = document.getElementById("messages");
  const div = document.createElement("div");
  div.className = "msg " + (m.sender_id === me.id ? "mine" : "theirs");
  
  let contentHTML = "";
  
  if (m.fileUrl) {
    const isImage = m.fileUrl.match(/\.(jpeg|jpg|gif|png|webp)$/i);
    const isAudio = m.fileUrl.match(/\.(mp3|wav|ogg|webm)$/i) || m.fileName === "Voice Note";
    
    if (isImage) {
      contentHTML += `<img src="${m.fileUrl}" style="max-width: 100%; border-radius: 8px; margin-bottom: 5px;" />`;
    } else if (isAudio) {
      contentHTML += `
        <div style="display: flex; flex-direction: column; gap: 4px; margin-bottom: 5px;">
          <span style="font-size: 12px; opacity: 0.8;">🎤 Voice Note / Audio</span>
          <audio controls src="${m.fileUrl}" style="width: 100%; max-width: 250px; height: 40px; outline: none;"></audio>
        </div>
      `;
    } else {
      contentHTML += `<a href="${m.fileUrl}" target="_blank" style="color: #60a5fa; text-decoration: underline; display: block; margin-bottom: 5px;">📎 Download ${m.fileName}</a>`;
    }
  }
  
  if (m.text && m.text.trim() !== "" && m.text !== m.fileName) {
    contentHTML += marked.parse(m.text);
  }
  
  if (contentHTML === "") return;

  div.innerHTML = contentHTML;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

function sendMessage(e) {
  e.preventDefault();
  const input = document.getElementById("msg");
  const text = input.value.trim();
  if (!text || !currentUser) return;
  socket.emit("send_message", { to: currentUser.id, text: text, fileUrl: null, fileName: null });
  input.value = "";
}

socket.on("message_sent", (m) => { addMessage(m); loadInbox(); });
socket.on("receive_message", (m) => {
  if (currentUser && m.sender_id === currentUser.id) {
    addMessage(m); 
  } else {
    unread.set(m.sender_id, (unread.get(m.sender_id) || 0) + 1);
    renderBadge(m.sender_id);
    flashTitle();
  }
  loadInbox(); 
});

function flashTitle() {
  if (document.hasFocus()) return;
  let on = false;
  const original = document.title;
  const id = setInterval(() => { document.title = on ? original : "💬 New message!"; on = !on; }, 800);
  window.addEventListener("focus", () => { clearInterval(id); document.title = original; }, { once: true });
}

// ==========================================
// FULL DUPLEX VOICE & VIDEO CALL (WEBRTC)
// ==========================================
let peerConnection;
let localStream;
let incomingOffer = null;
let incomingCallerId = null;
let isVideoCall = false;

// UPDATED: Added free TURN servers so video calls work across different networks
const rtcConfig = { 
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { 
      urls: "turn:openrelay.metered.ca:80",
      username: "openrelayproject",
      credential: "openrelayproject"
    },
    { 
      urls: "turn:openrelay.metered.ca:443",
      username: "openrelayproject",
      credential: "openrelayproject"
    }
  ] 
};

async function startCall(type) {
  if (!currentUser) return alert("Select a user first!");
  if (currentUser.username === "DEUS") return alert("DEUS is an AI, bro.");
  
  isVideoCall = (type === 'video');
  document.getElementById("call-status").textContent = `Calling ${currentUser.username}...`;
  document.getElementById("active-call-bar").style.display = "block";

  const constraints = { audio: true, video: isVideoCall };
  localStream = await navigator.mediaDevices.getUserMedia(constraints);
  
  if (isVideoCall) {
    document.getElementById("local-video").srcObject = localStream;
    document.getElementById("local-video").style.display = "block";
    document.getElementById("remote-video").style.display = "block";
  } else {
    document.getElementById("local-video").style.display = "none";
    document.getElementById("remote-video").style.display = "none";
  }

  createPeerConnection();
  localStream.getTracks().forEach((track) => peerConnection.addTrack(track, localStream));

  const offer = await peerConnection.createOffer();
  await peerConnection.setLocalDescription(offer);

  socket.emit("call_user", { to: currentUser.id, offer, isVideo: isVideoCall });
}

socket.on("incoming_call", async ({ from, callerName, offer, isVideo }) => {
  incomingOffer = offer;
  incomingCallerId = from;
  isVideoCall = isVideo;
  
  document.getElementById("caller-name").textContent = callerName; 
  document.getElementById("incoming-call-modal").style.display = "flex";

  const ringtone = new Audio("https://www.soundjay.com/phones/iphone-ringtone-opening.mp3");
  ringtone.loop = true;
  ringtone.play().catch(e => console.log("Audio play blocked:", e));
  window.currentRingtone = ringtone;
});

async function acceptCall() {
  document.getElementById("incoming-call-modal").style.display = "none";
  document.getElementById("active-call-bar").style.display = "block";
  document.getElementById("call-status").textContent = "📞 In Call...";
  if (window.currentRingtone) window.currentRingtone.pause();

  const constraints = { audio: true, video: isVideoCall }; 
  localStream = await navigator.mediaDevices.getUserMedia(constraints);
  
  if (isVideoCall) {
    document.getElementById("local-video").srcObject = localStream;
    document.getElementById("local-video").style.display = "block";
    document.getElementById("remote-video").style.display = "block";
  } else {
    document.getElementById("local-video").style.display = "none";
    document.getElementById("remote-video").style.display = "none";
  }

  createPeerConnection();
  localStream.getTracks().forEach((track) => peerConnection.addTrack(track, localStream));

  await peerConnection.setRemoteDescription(new RTCSessionDescription(incomingOffer));
  const answer = await peerConnection.createAnswer();
  await peerConnection.setLocalDescription(answer);

  socket.emit("answer_call", { to: incomingCallerId, answer });
}

function declineCall() {
  document.getElementById("incoming-call-modal").style.display = "none";
  if (window.currentRingtone) window.currentRingtone.pause();
  if (incomingCallerId) socket.emit("reject_call", { to: incomingCallerId });
  incomingOffer = null;
  incomingCallerId = null;
}

function createPeerConnection() {
  peerConnection = new RTCPeerConnection(rtcConfig);
  peerConnection.ontrack = (event) => {
    if (isVideoCall) {
      document.getElementById("remote-video").srcObject = event.streams[0];
    } else {
      const audio = new Audio();
      audio.srcObject = event.streams[0];
      audio.play();
    }
  };

  peerConnection.onicecandidate = (event) => {
    if (event.candidate) {
      const targetId = currentUser ? currentUser.id : incomingCallerId;
      socket.emit("ice_candidate", { to: targetId, candidate: event.candidate });
    }
  };
}

socket.on("call_answered", async ({ answer }) => {
  await peerConnection.setRemoteDescription(new RTCSessionDescription(answer));
  document.getElementById("call-status").textContent = "📞 Connected";
});

socket.on("ice_candidate", async ({ candidate }) => {
  if (peerConnection) await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
});

socket.on("call_rejected", () => { endCall(false); });
socket.on("call_ended", () => { endCall(false); });

function endCall(notifyOther = true) {
  if (peerConnection) peerConnection.close();
  if (localStream) localStream.getTracks().forEach((t) => t.stop());
  
  if (notifyOther) {
    const targetId = currentUser ? currentUser.id : incomingCallerId;
    if (targetId) socket.emit("end_call", { to: targetId });
  }

  document.getElementById("active-call-bar").style.display = "none";
  document.getElementById("incoming-call-modal").style.display = "none";
  document.getElementById("local-video").srcObject = null;
  document.getElementById("remote-video").srcObject = null;
  if (window.currentRingtone) window.currentRingtone.pause();
  
  peerConnection = null;
  localStream = null;
  incomingOffer = null;
  incomingCallerId = null;
}

loadInbox();
