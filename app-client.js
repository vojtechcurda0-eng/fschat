const THEME_STORAGE_KEY = "fschat_theme_mode";

function getSystemTheme() {
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyThemeMode(mode) {
  const chosen = mode || "system";
  localStorage.setItem(THEME_STORAGE_KEY, chosen);

  if (chosen === "system") {
    const sys = getSystemTheme();
    if (sys === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
  } else if (chosen === "dark") {
    document.documentElement.setAttribute("data-theme", "dark");
  } else if (chosen === "green") {
    document.documentElement.setAttribute("data-theme", "green");
  } else {
    document.documentElement.removeAttribute("data-theme");
  }

  const select = document.getElementById("theme-select");
  if (select && select.value !== chosen) {
    select.value = chosen;
  }
}

applyThemeMode(localStorage.getItem(THEME_STORAGE_KEY) || "system");

if (window.matchMedia) {
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if ((localStorage.getItem(THEME_STORAGE_KEY) || "system") === "system") {
      applyThemeMode("system");
    }
  });
}

let currentUser = null;
let allUsers = [];
let conversations = [];
let activePartnerId = null;
let pendingAvatarDataUrl = undefined;

const authScreen = document.getElementById("auth-screen");
const appShell = document.getElementById("app-shell");
const loginForm = document.getElementById("login-form");
const loginError = document.getElementById("login-error");
const userSearch = document.getElementById("user-search");
const convList = document.getElementById("conv-list");
const usersList = document.getElementById("users-list");
const messagesList = document.getElementById("messages-list");
const messageForm = document.getElementById("message-form");
const messageInput = document.getElementById("message-input");
const sendBtn = document.getElementById("send-btn");

const myAvatarEl = document.getElementById("my-avatar");
const myNameEl = document.getElementById("my-name");
const myHandleEl = document.getElementById("my-handle");

const profileModal = document.getElementById("profile-modal");
const openProfileBtn = document.getElementById("open-profile-btn");
const closeProfileBtn = document.getElementById("close-profile-btn");
const profilePhotoInput = document.getElementById("profile-photo-input");
const profileDisplayNameInput = document.getElementById("profile-display-name");
const nameCooldownInfo = document.getElementById("name-cooldown-info");
const themeSelect = document.getElementById("theme-select");
const saveProfileBtn = document.getElementById("save-profile-btn");
const profileStatus = document.getElementById("profile-status");
const modalAvatarEl = document.getElementById("modal-avatar");

function renderAvatar(el, user) {
  if (!el) return;
  if (user && user.avatarUrl) {
    el.innerHTML = `<img src="${user.avatarUrl}" alt="">`;
  } else {
    const label = (user?.displayName || user?.username || "?").trim().charAt(0).toUpperCase() || "?";
    el.textContent = label;
  }
}

function updateMyBar() {
  if (!currentUser) return;
  renderAvatar(myAvatarEl, currentUser);
  myNameEl.textContent = currentUser.displayName;
  myHandleEl.textContent = `@${currentUser.username}`;
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Chyba ${res.status}`);
  }
  return data;
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderSidebar() {
  const q = userSearch.value.trim().toLowerCase();

  convList.innerHTML = "";
  const filteredConvs = conversations.filter(
    (c) =>
      !q ||
      c.user.displayName.toLowerCase().includes(q) ||
      c.user.username.toLowerCase().includes(q) ||
      (c.lastMessage || "").toLowerCase().includes(q)
  );

  if (!filteredConvs.length) {
    convList.innerHTML = `<div class="hint" style="padding:4px 8px;">Zatím žádné konverzace</div>`;
  } else {
    for (const c of filteredConvs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `user-item ${c.user.id === activePartnerId ? "active" : ""}`;
      btn.innerHTML = `
        <div class="avatar">${c.user.avatarUrl ? `<img src="${c.user.avatarUrl}" alt="">` : (c.user.displayName || "?")[0].toUpperCase()}</div>
        <div class="user-meta">
          <div class="user-name">${escapeHtml(c.user.displayName)}</div>
          <div class="user-sub">${escapeHtml(c.lastMessage || "")}</div>
        </div>
      `;
      btn.addEventListener("click", () => selectPartner(c.user.id));
      convList.appendChild(btn);
    }
  }

  usersList.innerHTML = "";
  const filteredUsers = allUsers.filter(
    (u) =>
      !q ||
      u.displayName.toLowerCase().includes(q) ||
      u.username.toLowerCase().includes(q)
  );

  if (!filteredUsers.length) {
    usersList.innerHTML = `<div class="hint" style="padding:4px 8px;">Žádní další schválení uživatelé</div>`;
  } else {
    for (const u of filteredUsers) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `user-item ${u.id === activePartnerId ? "active" : ""}`;
      btn.innerHTML = `
        <div class="avatar">${u.avatarUrl ? `<img src="${u.avatarUrl}" alt="">` : (u.displayName || "?")[0].toUpperCase()}</div>
        <div class="user-meta">
          <div class="user-name">${escapeHtml(u.displayName)}</div>
          <div class="user-sub">@${escapeHtml(u.username)}</div>
        </div>
      `;
      btn.addEventListener("click", () => selectPartner(u.id));
      usersList.appendChild(btn);
    }
  }
}

async function selectPartner(userId) {
  activePartnerId = userId;
  const partner =
    allUsers.find((u) => u.id === userId) ||
    conversations.find((c) => c.user.id === userId)?.user;

  document.getElementById("active-name").textContent = partner ? partner.displayName : "Uživatel";
  document.getElementById("active-sub").textContent = partner ? `@${partner.username}` : "";
  renderAvatar(document.getElementById("active-avatar"), partner);

  messageInput.disabled = false;
  sendBtn.disabled = false;
  messageInput.focus();

  renderSidebar();
  await loadMessages(userId);
}

async function loadMessages(partnerId, knownIdsBefore = null) {
  if (!partnerId) return;
  const data = await api(`/api/messages?withUserId=${encodeURIComponent(partnerId)}`);
  const list = data.messages || [];

  const existingIds = new Set([...messagesList.querySelectorAll("[data-msg-id]")].map((el) => el.dataset.msgId));
  const sameList =
    list.length === existingIds.size && list.every((m) => existingIds.has(m.id));

  if (sameList) return;

  messagesList.innerHTML = "";
  for (const m of list) {
    const isOut = m.senderId === currentUser.id;
    const div = document.createElement("div");
    div.className = `msg ${isOut ? "out" : "in"}`;
    div.dataset.msgId = m.id;
    if (knownIdsBefore && knownIdsBefore.has(m.id)) {
      div.style.animation = "none";
    }
    const time = m.createdAt
      ? new Date(m.createdAt).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" })
      : "";
    div.innerHTML = `${escapeHtml(m.text)}<div class="msg-time">${time}</div>`;
    messagesList.appendChild(div);
  }
  messagesList.scrollTop = messagesList.scrollHeight;
}

async function refreshSidebarData() {
  const [uRes, cRes] = await Promise.all([api("/api/users"), api("/api/conversations")]);
  allUsers = uRes.users || [];
  conversations = cRes.conversations || [];
  renderSidebar();
}

function openProfileModal() {
  if (!currentUser) return;
  pendingAvatarDataUrl = undefined;
  profileDisplayNameInput.value = currentUser.displayName || "";
  themeSelect.value = localStorage.getItem(THEME_STORAGE_KEY) || "system";
  profileStatus.textContent = "";
  profileStatus.className = "hint";
  renderAvatar(modalAvatarEl, currentUser);

  const cooldownMs = 24 * 60 * 60 * 1000;
  const lastChange = currentUser.lastNameChangeAt ? new Date(currentUser.lastNameChangeAt).getTime() : 0;
  if (lastChange && Date.now() - lastChange < cooldownMs) {
    const hoursLeft = Math.ceil((cooldownMs - (Date.now() - lastChange)) / (60 * 60 * 1000));
    nameCooldownInfo.textContent = `Jméno bylo nedávno změněno. Další změna bude možná zhruba za ${hoursLeft} h.`;
  } else {
    nameCooldownInfo.textContent = "Jméno můžeš změnit jednou za 24 hodin.";
  }

  profileModal.classList.add("open");
}

function closeProfileModal() {
  profileModal.classList.remove("open");
}

openProfileBtn?.addEventListener("click", openProfileModal);
closeProfileBtn?.addEventListener("click", closeProfileModal);
profileModal?.addEventListener("click", (e) => {
  if (e.target === profileModal) closeProfileModal();
});

themeSelect?.addEventListener("change", () => {
  applyThemeMode(themeSelect.value);
});

profilePhotoInput?.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    profileStatus.textContent = "Obrázek je větší než 2 MB.";
    profileStatus.className = "err";
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    pendingAvatarDataUrl = String(reader.result || "");
    modalAvatarEl.innerHTML = `<img src="${pendingAvatarDataUrl}" alt="">`;
  };
  reader.readAsDataURL(file);
});

saveProfileBtn?.addEventListener("click", async () => {
  profileStatus.textContent = "Ukládám...";
  profileStatus.className = "hint";

  try {
    const payload = {
      displayName: profileDisplayNameInput.value.trim()
    };
    if (pendingAvatarDataUrl !== undefined) {
      payload.avatarDataUrl = pendingAvatarDataUrl;
    }

    const res = await api("/api/profile", {
      method: "POST",
      body: JSON.stringify(payload)
    });

    currentUser = res.user;
    updateMyBar();
    applyThemeMode(themeSelect.value);
    profileStatus.textContent = "Profil a vzhled uloženy.";
    profileStatus.className = "ok";
    setTimeout(closeProfileModal, 500);
  } catch (err) {
    profileStatus.textContent = err.message;
    profileStatus.className = "err";
  }
});

loginForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginError.textContent = "";
  try {
    const res = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({
        username: document.getElementById("login-username").value.trim(),
        password: document.getElementById("login-password").value
      })
    });
    currentUser = res.user;
    await bootChat();
  } catch (err) {
    loginError.textContent = err.message;
  }
});

document.getElementById("logout-btn")?.addEventListener("click", async () => {
  await api("/api/logout", { method: "POST" });
  currentUser = null;
  appShell.style.display = "none";
  authScreen.style.display = "grid";
});

userSearch?.addEventListener("input", renderSidebar);

messageInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    if (!sendBtn.disabled && messageInput.value.trim()) {
      messageForm.requestSubmit();
    }
  }
});

messageForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activePartnerId) return;
  const text = messageInput.value.trim();
  if (!text) return;

  messageInput.value = "";
  try {
    const currentIds = new Set([...messagesList.querySelectorAll("[data-msg-id]")].map((el) => el.dataset.msgId));
    await api("/api/messages", {
      method: "POST",
      body: JSON.stringify({ recipientId: activePartnerId, text })
    });
    await Promise.all([loadMessages(activePartnerId, currentIds), refreshSidebarData()]);
  } catch (err) {
    messageInput.value = text;
    alert(err.message);
  }
});

function connectEvents() {
  const es = new EventSource("/api/events");
  es.addEventListener("message", async (ev) => {
    try {
      const payload = JSON.parse(ev.data || "{}");
      await refreshSidebarData();
      if (
        activePartnerId &&
        (payload.senderId === activePartnerId || payload.recipientId === activePartnerId)
      ) {
        const currentIds = new Set([...messagesList.querySelectorAll("[data-msg-id]")].map((el) => el.dataset.msgId));
        await loadMessages(activePartnerId, currentIds);
      }
    } catch {}
  });

  es.addEventListener("user_status", async () => {
    try {
      const s = await api("/api/session");
      if (s.user) {
        currentUser = s.user;
        updateMyBar();
      }
      await refreshSidebarData();
    } catch {}
  });
}

async function bootChat() {
  authScreen.style.display = "none";
  appShell.style.display = "grid";
  updateMyBar();
  await refreshSidebarData();
  connectEvents();
}

(async function init() {
  try {
    const s = await api("/api/session");
    if (s.user && s.user.status === "approved") {
      currentUser = s.user;
      await bootChat();
    } else {
      authScreen.style.display = "grid";
    }
  } catch {
    authScreen.style.display = "grid";
  }
})();
