const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
const ws = new WebSocket(
  `${protocol}//${window.location.host}?username=${encodeURIComponent(USERNAME)}`,
);

const chatContainer = document.getElementById("chat-container");

ws.onopen = () => {
  console.log("Connected to server");
  // Join the specific room
  ws.send(JSON.stringify({ type: "join", room: ROOM_ID }));
  scrollToBottom();
};

ws.onmessage = (event) => {
  const data = JSON.parse(event.data);
if (data.type === "room_full") {
  alert(data.message);
  window.location.href = `/dashboard?username=${encodeURIComponent(USERNAME)}`;
  return;
}

  if (data.type === "new_item") {
    if (data.item.type === "text") {
      appendMessage(data.item);
    } else if (data.item.type === "image") {
      appendImageCard(data.item);
    }
    scrollToBottom();
  } else if (data.type === "comment_update") {
    addCommentToUI(data.itemId, data.comment);
  } else if (data.type === "room-members") {
    updateMembersList(data.members);
  }
};

function updateMembersList(members) {
  const list = document.getElementById("members-list");
  if (!list) return;
  list.innerHTML = "";
  members.forEach((member) => {
    const div = document.createElement("div");
    div.className = "member-item";
    div.innerText = member;
    list.appendChild(div);
  });
}

function scrollToBottom() {
  chatContainer.scrollTop = chatContainer.scrollHeight;
}

function sendMessage() {
  const input = document.getElementById("messageInput");
  const text = input.value.trim();
  if (text) {
    ws.send(JSON.stringify({ type: "message", message: text }));
    input.value = "";
  }
}

function uploadImage() {
  const fileInput = document.getElementById("imageUpload");
  const file = fileInput.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = () => {
    const fileData = reader.result;
    ws.send(JSON.stringify({ type: "upload", filename: file.name, fileData }));
    fileInput.value = ""; // Reset
  };
  reader.readAsDataURL(file);
}

// --- UI Helpers ---

function appendMessage(item) {
  const isMe = item.sender === USERNAME;
  const div = document.createElement("div");
  div.className = `message ${isMe ? "my-message" : "other-message"}`;
  div.innerHTML = `
        <div class="sender">${item.sender}</div>
        <div class="content">${item.content}</div>
        <div class="timestamp">${new Date(item.timestamp).toLocaleTimeString()}</div>
    `;
  chatContainer.appendChild(div);
}

function appendImageCard(item) {
  const div = document.createElement("div");
  div.className = "image-card";
  div.id = `card-${item.id}`;
  div.innerHTML = `
        <div class="sender">${item.sender} shared an image:</div>
        <img src="${item.content}" alt="Shared Image">
        <div class="timestamp">${new Date(item.timestamp).toLocaleTimeString()}</div>
        
        <div class="actions">
            <button onclick="toggleComments('${item.id}')">
              Comments (<span id="count-${item.id}">0</span>)
            </button>
        </div>

        <div class="comments-section hidden" id="comments-${item.id}">
            <div class="comments-list" id="list-${item.id}"></div>
            <div class="comment-input">
                <input type="text" id="input-${item.id}" placeholder="Add a comment...">
                <button onclick="sendComment('${item.id}')">Post</button>
            </div>
        </div>
    `;

  chatContainer.appendChild(div);

  const allImages = document.querySelectorAll(".image-card");

  if (allImages.length > 5) {
    allImages[0].remove();
  }
}


function toggleComments(id) {
  const section = document.getElementById(`comments-${id}`);
  section.classList.toggle("hidden");
}

function sendComment(itemId) {
  const input = document.getElementById(`input-${itemId}`);
  const text = input.value.trim();
  if (text) {
    ws.send(JSON.stringify({ type: "comment", itemId, commentText: text }));
    input.value = "";
  }
}

function addCommentToUI(itemId, comment) {
  const list = document.getElementById(`list-${itemId}`);
  if (list) {
    const div = document.createElement("div");
    div.className = "comment";
    div.innerHTML = `<strong>${comment.sender}:</strong> ${comment.text}`;
    list.appendChild(div);

    // Update count
    const countSpan = document.getElementById(`count-${itemId}`);
    if (countSpan) {
      countSpan.innerText = parseInt(countSpan.innerText) + 1;
    }
  }
}

// Initial scroll
window.onload = scrollToBottom;
