const appEl = document.getElementById("app");
const chatListEl = document.getElementById("chat-list");
const searchEl = document.getElementById("search");
const newChatBtn = document.getElementById("new-chat-button");
const mobileBackBtn = document.getElementById("mobile-back");
const logoutBtn = document.getElementById("logout-button");
const adminLinkEl = document.getElementById("admin-link");
const profileLinkEl = document.getElementById("profile-link");
const profileNameEl = document.getElementById("profile-name");
const profileHandleEl = document.getElementById("profile-handle");
const profileAvatarEl = document.getElementById("profile-avatar");
const personNameEl = document.getElementById("person-name");
const personStateEl = document.getElementById("person-state");
const personAvatarEl = document.getElementById("person-avatar");
const messagesEl = document.getElementById("messages");
const composerEl = document.getElementById("composer");
const messageInputEl = document.getElementById("message-input");
const sendBtnEl = composerEl?.querySelector("button[type='submit']");

let currentUser = null;
let conversations = [];
let activePartner = null;

function esc(s) {
  return String(s || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function initials(name) {
  return String(name || "?").trim().slice(0, 2).toUpperCase() || "?";
}

function setAvatar(el, user) {
  if (!el) return;
  if (user?.avatarUrl) {
    el.innerHTML = `<img src="${esc(user.avatarUrl)}" alt="${esc(user.displayName)}">`;
  } else {
    el.textContent = initials(user?.displayName || user?.username);
  }
}

function showLoginModal() {
  if (document.getElementById("login-modal")) return;
  const cover = document.createElement("div");
  cover.id = "login-modal";
  cover.className = "auth-cover";
  cover.innerHTML = `
    <div class="auth-card">
      <h1>Přihlášení do FSChat</h1>
      <p>Přihlaste se schváleným účtem nebo si vytvořte nový profil.</p>
      <form id="app-login-form">
        <label>Uživatelské jméno<input name="username" required></label>
        <label>Heslo<input name="password" type="password" required></label>
        <p class="auth-error" id="app-login-error"></p>
        <button class="primary" type="submit">Přihlásit se</button>
      </form>
      <p style="margin-top:14px;text-align:center">Nemáte účet? <a class="text-link" href="/signup.html">Vytvořit profil</a> · <a class="text-link" href="/admin.html">Administrace</a></p>
    </div>
  `;
  document.body.appendChild(cover);

  document.getElementById("app-login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("app-login-error");
    errEl.textContent = "";
    const fd = new FormData(e.currentTarget);
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: fd.get("username"),
        password: fd.get("password")
      })
    });
    const data = await res.json();
    if (!res.ok) {
      errEl.textContent = data.error || "Přihlášení se nezdařilo.";
      return;
    }
    cover.remove();
    await initApp();
  });
}

async function openNewChatModal() {
  if (!currentUser) return;
  const cover = document.createElement("div");
  cover.className = "dialog-cover";
  cover.innerHTML = `
    <div class="dialog-card">
      <h2>Nová konverzace</h2>
      <p>Vyhledejte uživatele podle jména nebo uživatelského jména.</p>
      <input id="modal-user-search" placeholder="Hledat uživatele..." style="width:100%;height:40px;padding:0 11px;border:1px solid #dfe6f0;border-radius:10px">
      <div class="dialog-list" id="modal-user-list">Načítám...</div>
      <button class="primary" id="close-modal-btn" type="button" style="background:#eef2f7;color:#34445a;margin-top:12px">Zavřít</button>
    </div>
  `;
  document.body.appendChild(cover);
  document.getElementById("close-modal-btn").addEventListener("click", () => cover.remove());

  const input = document.getElementById("modal-user-search");
  const list = document.getElementById("modal-user-list");

  async function loadUsers(q = "") {
    const res = await fetch(`/api/users?q=${encodeURIComponent(q)}`);
    const data = await res.json();
    const users = data.users || [];
    if (!users.length) {
      list.innerHTML = `<div class="empty-chat">Žádní uživatelé nenalezeni.</div>`;
      return;
    }
    list.innerHTML = users
      .map(
        (u) => `<button class="dialog-result" data-id="${esc(u.id)}" type="button">
          <strong>${esc(u.displayName)}</strong> <span style="color:#68758a">@${esc(u.username)}</span>
        </button>`
      )
      .join("");
    list.querySelectorAll(".dialog-result").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const chosen = users.find((u) => u.id === btn.dataset.id);
        cover.remove();
        if (chosen) await selectPartner(chosen);
      });
    });
  }

  input.addEventListener("input", () => loadUsers(input.value));
  await loadUsers();
}

function renderConversations() {
  const q = (searchEl?.value || "").trim().toLowerCase();
  const filtered = conversations.filter(
    (c) =>
      !q ||
      c.user.displayName.toLowerCase().includes(q) ||
      c.user.username.toLowerCase().includes(q) ||
      (c.lastMessage || "").toLowerCase().includes(q)
  );

  if (!filtered.length) {
    chatListEl.innerHTML = `<div class="empty-chat" style="padding:20px">Zatím žádné konverzace. Klikněte na + a začněte psát.</div>`;
    return;
  }

  chatListEl.innerHTML = filtered
    .map((c) => {
      const isActive = activePartner?.id === c.user.id;
      const timeText = new Date(c.lastMessageAt).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" });
      return `
        <button class="chat-item ${isActive ? "active" : ""}" data-id="${esc(c.user.id)}" type="button">
          <div class="avatar">${c.user.avatarUrl ? `<img src="${esc(c.user.avatarUrl)}" alt="">` : esc(initials(c.user.displayName))}</div>
          <div class="item-copy">
            <div class="item-top"><span class="item-name">${esc(c.user.displayName)}</span><span class="item-time">${esc(timeText)}</span></div>
            <div class="item-preview">${esc(c.lastMessage || "")}</div>
          </div>
        </button>
      `;
    })
    .join("");

  chatListEl.querySelectorAll(".chat-item").forEach((el) => {
    el.addEventListener("click", () => {
      const found = conversations.find((c) => c.user.id === el.dataset.id)?.user;
      if (found) selectPartner(found);
    });
  });
}

async function loadMessages() {
  if (!activePartner) return;
  const res = await fetch(`/api/messages?withUserId=${encodeURIComponent(activePartner.id)}`);
  if (!res.ok) return;
  const data = await res.json();
  const list = data.messages || [];

  if (!list.length) {
    messagesEl.innerHTML = `<div class="empty-chat">Zatím tu nejsou žádné zprávy. Napište první zprávu uživateli @${esc(activePartner.username)}.</div>`;
    return;
  }

  messagesEl.innerHTML = list
    .map((m) => {
      const mine = m.senderId === currentUser.id;
      const timeStr = new Date(m.createdAt).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" });
      return `
        <div class="message ${mine ? "mine" : ""}">
          <div class="message-content">${esc(m.text)}</div>
          <span class="message-time">${esc(timeStr)}</span>
        </div>
      `;
    })
    .join("");
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

async function selectPartner(partner) {
  activePartner = partner;
  personNameEl.textContent = partner.displayName;
  personStateEl.textContent = `@${partner.username}`;
  setAvatar(personAvatarEl, partner);
  messageInputEl.disabled = false;
  sendBtnEl.disabled = false;
  appEl?.classList.add("show-conversation");
  renderConversations();
  await loadMessages();
}

async function refreshConversations() {
  const res = await fetch("/api/conversations");
  if (!res.ok) return;
  const data = await res.json();
  conversations = data.conversations || [];
  renderConversations();
}

async function initApp() {
  const res = await fetch("/api/session");
  const data = await res.json();
  currentUser = data.user || null;

  if (!currentUser) {
    profileNameEl.textContent = "Nepřihlášený uživatel";
    profileHandleEl.textContent = "";
    profileLinkEl.hidden = false;
    adminLinkEl.hidden = false;
    logoutBtn.hidden = true;
    messageInputEl.disabled = true;
    sendBtnEl.disabled = true;
    showLoginModal();
    return;
  }

  profileNameEl.textContent = currentUser.displayName;
  profileHandleEl.textContent = `@${currentUser.username}`;
  setAvatar(profileAvatarEl, currentUser);
  profileLinkEl.hidden = true;
  adminLinkEl.hidden = currentUser.role !== "admin";
  logoutBtn.hidden = false;

  await refreshConversations();
  if (!activePartner && conversations.length > 0) {
    await selectPartner(conversations[0].user);
  }
}

searchEl?.addEventListener("input", renderConversations);
newChatBtn?.addEventListener("click", openNewChatModal);
mobileBackBtn?.addEventListener("click", () => appEl?.classList.remove("show-conversation"));

logoutBtn?.addEventListener("click", async () => {
  await fetch("/api/logout", { method: "POST" });
  activePartner = null;
  conversations = [];
  await initApp();
});

composerEl?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activePartner || !currentUser) return;
  const text = messageInputEl.value.trim();
  if (!text) return;

  const res = await fetch("/api/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recipientId: activePartner.id, text })
  });
  if (res.ok) {
    messageInputEl.value = "";
    await loadMessages();
    await refreshConversations();
  }
});

function connectAppEvents() {
  const es = new EventSource("/api/events");

  es.addEventListener("message", async (e) => {
    if (!currentUser) return;
    try {
      const payload = JSON.parse(e.data || "{}");
      const involvesMe =
        payload.senderId === currentUser.id || payload.recipientId === currentUser.id;
      if (!involvesMe) return;

      await refreshConversations();
      if (
        activePartner &&
        (payload.senderId === activePartner.id || payload.recipientId === activePartner.id)
      ) {
        await loadMessages();
      }
    } catch {
      // ignorovat chybný payload
    }
  });

  es.addEventListener("user_status", async (e) => {
    if (!currentUser) return;
    try {
      const payload = JSON.parse(e.data || "{}");
      if (payload.userId === currentUser.id) {
        await initApp();
      }
    } catch {
      // ignorovat chybný payload
    }
  });
}

initApp();
connectAppEvents();
