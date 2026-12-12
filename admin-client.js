const logoutBtn = document.getElementById("logout");
const refreshBtn = document.getElementById("refresh-btn");
const setupCard = document.getElementById("setup-card");
const loginCard = document.getElementById("login-card");
const adminPanel = document.getElementById("admin-panel");
const setupForm = document.getElementById("setup-form");
const loginForm = document.getElementById("login-form");

const usersListEl = document.getElementById("users-list");
const userSearchEl = document.getElementById("user-search");
const filterTabsEl = document.getElementById("filter-tabs");
const auditListEl = document.getElementById("audit-list");

const statTotalEl = document.getElementById("stat-total");
const statPendingEl = document.getElementById("stat-pending");
const statApprovedEl = document.getElementById("stat-approved");
const statAuditsEl = document.getElementById("stat-audits");

const reviewHeading = document.getElementById("review-heading");
const reviewPlaceholder = document.getElementById("review-placeholder");
const reviewConversationsEl = document.getElementById("review-conversations");
const reviewMessagesEl = document.getElementById("review-messages");
const reviewBackBtn = document.getElementById("review-back");

const avatarInput = document.getElementById("admin-avatar");
const avatarPreview = document.getElementById("admin-avatar-preview");

let adminAvatarDataUrl = null;
let allUsers = [];
let activeFilter = "all";
let currentReviewUserId = null;
let currentReviewPartnerId = null;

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

function statusLabel(status) {
  if (status === "approved") return "Schváleno";
  if (status === "rejected") return "Zamítnuto";
  return "Čeká na schválení";
}

avatarInput?.addEventListener("change", () => {
  const file = avatarInput.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    adminAvatarDataUrl = String(reader.result || "");
    avatarPreview.hidden = false;
    avatarPreview.innerHTML = `<img src="${adminAvatarDataUrl}" alt="Náhled fotky">`;
  };
  reader.readAsDataURL(file);
});

async function loadAdminState({ refreshReview = false } = {}) {
  const res = await fetch("/api/admin/state");
  const data = await res.json();

  setupCard.hidden = true;
  loginCard.hidden = true;
  adminPanel.hidden = true;
  logoutBtn.hidden = true;
  refreshBtn.hidden = true;

  if (data.needsSetup) {
    setupCard.hidden = false;
    return;
  }
  if (!data.authenticated) {
    loginCard.hidden = false;
    return;
  }

  adminPanel.hidden = false;
  logoutBtn.hidden = false;
  refreshBtn.hidden = false;

  allUsers = data.users || [];
  const logs = data.auditLogs || [];

  statTotalEl.textContent = String(allUsers.length);
  statPendingEl.textContent = String(allUsers.filter((u) => u.status === "pending").length);
  statApprovedEl.textContent = String(allUsers.filter((u) => u.status === "approved").length);
  statAuditsEl.textContent = String(logs.length);

  renderUsers();
  renderAudit(logs);

  if (refreshReview && currentReviewUserId) {
    if (currentReviewPartnerId) {
      await openReviewMessages(currentReviewUserId, currentReviewPartnerId, { silent: true });
    } else {
      await openReviewConversations(currentReviewUserId, { silent: true });
    }
  }
}

function renderUsers() {
  const q = (userSearchEl?.value || "").trim().toLowerCase();

  const filtered = allUsers.filter((u) => {
    const matchesFilter = activeFilter === "all" || u.status === activeFilter;
    const matchesQuery =
      !q ||
      u.displayName.toLowerCase().includes(q) ||
      u.username.toLowerCase().includes(q);
    return matchesFilter && matchesQuery;
  });

  if (!filtered.length) {
    usersListEl.innerHTML = `<div class="empty">Žádné účty neodpovídají zvolenému filtru.</div>`;
    return;
  }

  usersListEl.innerHTML = filtered
    .map((u) => {
      const isSelected = currentReviewUserId === u.id;
      const isApproved = u.status === "approved";
      const isRejected = u.status === "rejected";

      return `
        <div class="user-row ${isSelected ? "selected" : ""}">
          <div class="avatar">${u.avatarUrl ? `<img src="${esc(u.avatarUrl)}" alt="">` : esc(initials(u.displayName))}</div>
          <div class="user-copy">
            <div class="user-title">
              <span>${esc(u.displayName)}</span>
              <span class="user-handle">@${esc(u.username)}</span>
            </div>
            <div class="user-meta">
              <span class="badge ${esc(u.status)}">${esc(statusLabel(u.status))}</span>
              <span class="badge ${u.role === "admin" ? "admin" : "user"}">${u.role === "admin" ? "Správce" : "Uživatel"}</span>
            </div>
          </div>
          <div class="user-actions">
            ${!isApproved ? `<button class="btn success sm" data-action="approve" data-id="${esc(u.id)}" type="button">Schválit</button>` : ""}
            ${!isRejected && u.role !== "admin" ? `<button class="btn danger sm" data-action="reject" data-id="${esc(u.id)}" type="button">Zamítnout</button>` : ""}
            <button class="btn secondary sm" data-action="review" data-id="${esc(u.id)}" type="button">Zprávy</button>
          </div>
        </div>
      `;
    })
    .join("");

  usersListEl.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      const action = btn.dataset.action;

      if (action === "approve" || action === "reject") {
        btn.disabled = true;
        await fetch(`/api/admin/users/${encodeURIComponent(id)}/status`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: action === "approve" ? "approved" : "rejected" })
        });
        await loadAdminState();
      } else if (action === "review") {
        await openReviewConversations(id);
      }
    });
  });
}

async function openReviewConversations(userId, { silent = false } = {}) {
  currentReviewUserId = userId;
  currentReviewPartnerId = null;
  renderUsers();

  reviewPlaceholder.hidden = true;
  reviewBackBtn.hidden = true;
  reviewMessagesEl.innerHTML = "";
  if (!silent) {
    reviewConversationsEl.innerHTML = `<div class="empty">Načítám konverzace...</div>`;
  }

  const res = await fetch(`/api/admin/review?userId=${encodeURIComponent(userId)}`);
  const data = await res.json();
  reviewHeading.textContent = `Konverzace: @${data.targetUser?.username || ""}`;

  const partners = data.partners || [];
  if (!partners.length) {
    reviewConversationsEl.innerHTML = `<div class="empty">Tento uživatel zatím nemá žádné konverzace.</div>`;
    return;
  }

  reviewConversationsEl.innerHTML = partners
    .map(
      (p) => `
      <div class="conversation-row">
        <div class="avatar">${p.avatarUrl ? `<img src="${esc(p.avatarUrl)}" alt="">` : esc(initials(p.displayName))}</div>
        <div class="conversation-copy">
          <div class="conversation-name">${esc(p.displayName)}</div>
          <div class="conversation-meta">@${esc(p.username)}</div>
        </div>
        <button class="btn secondary sm" data-partner="${esc(p.id)}" type="button">Otevřít chat</button>
      </div>
    `
    )
    .join("");

  reviewConversationsEl.querySelectorAll("button[data-partner]").forEach((btn) => {
    btn.addEventListener("click", () => openReviewMessages(userId, btn.dataset.partner));
  });
}

async function openReviewMessages(userId, partnerId, { silent = false } = {}) {
  currentReviewUserId = userId;
  currentReviewPartnerId = partnerId;
  reviewConversationsEl.innerHTML = "";
  if (!silent) {
    reviewMessagesEl.innerHTML = `<div class="empty">Načítám zprávy...</div>`;
  }

  const res = await fetch(`/api/admin/review?userId=${encodeURIComponent(userId)}&partnerId=${encodeURIComponent(partnerId)}`);
  const data = await res.json();

  reviewBackBtn.hidden = false;
  reviewHeading.textContent = `@${data.targetUser?.username || ""} ↔ @${data.partnerUser?.username || ""}`;

  const msgs = data.messages || [];
  if (!msgs.length) {
    reviewMessagesEl.innerHTML = `<div class="empty">V této konverzaci nejsou žádné zprávy.</div>`;
    return;
  }

  reviewMessagesEl.innerHTML = `<div class="review-chat"><div class="review-thread">${msgs
    .map((m) => {
      const mine = m.senderId === userId;
      const senderHandle = mine ? data.targetUser?.username : data.partnerUser?.username;
      const timeStr = new Date(m.createdAt).toLocaleString("cs-CZ", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
      });
      return `
        <div class="review-message ${mine ? "mine" : ""}">
          <div class="review-bubble">
            <div class="review-sender">@${esc(senderHandle || "uživatel")}</div>
            <div class="review-body">${esc(m.text)}</div>
            <span class="review-time">${esc(timeStr)}</span>
          </div>
        </div>
      `;
    })
    .join("")}</div></div>`;

  const threadEl = reviewMessagesEl.querySelector(".review-thread");
  if (threadEl) threadEl.scrollTop = threadEl.scrollHeight;
}

reviewBackBtn?.addEventListener("click", () => {
  if (currentReviewUserId) openReviewConversations(currentReviewUserId);
});

function renderAudit(logs) {
  if (!logs.length) {
    auditListEl.innerHTML = `<div class="empty">Zatím žádné záznamy v auditu.</div>`;
    return;
  }
  auditListEl.innerHTML = logs
    .map((l) => {
      const timeStr = new Date(l.createdAt).toLocaleString("cs-CZ", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
      });
      return `
        <div class="audit-row">
          <div class="audit-top">
            <div><span class="audit-tag">${esc(l.action)}</span> <strong>@${esc(l.actorUsername)}</strong></div>
            <span class="audit-time">${esc(timeStr)}</span>
          </div>
          <div class="audit-details">${esc(l.details)}</div>
        </div>
      `;
    })
    .join("");
}

userSearchEl?.addEventListener("input", renderUsers);

filterTabsEl?.querySelectorAll(".tab-btn").forEach((tab) => {
  tab.addEventListener("click", () => {
    filterTabsEl.querySelectorAll(".tab-btn").forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    activeFilter = tab.dataset.filter || "all";
    renderUsers();
  });
});

refreshBtn?.addEventListener("click", () => loadAdminState());

setupForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const msgEl = setupForm.querySelector(".form-message");
  msgEl.textContent = "";
  const fd = new FormData(setupForm);
  const res = await fetch("/api/admin/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      setupKey: fd.get("setupKey"),
      username: fd.get("username"),
      displayName: fd.get("displayName"),
      password: fd.get("password"),
      avatarDataUrl: adminAvatarDataUrl
    })
  });
  const data = await res.json();
  if (!res.ok) {
    msgEl.textContent = data.error || "Nastavení se nezdařilo.";
    return;
  }
  await loadAdminState();
});

loginForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const msgEl = loginForm.querySelector(".form-message");
  msgEl.textContent = "";
  const fd = new FormData(loginForm);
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
    msgEl.textContent = data.error || "Přihlášení se nezdařilo.";
    return;
  }
  await loadAdminState();
});

logoutBtn?.addEventListener("click", async () => {
  await fetch("/api/logout", { method: "POST" });
  currentReviewUserId = null;
  currentReviewPartnerId = null;
  await loadAdminState();
});

function connectAdminEvents() {
  const es = new EventSource("/api/events");

  es.addEventListener("signup", async () => {
    if (!adminPanel.hidden) {
      await loadAdminState();
    }
  });

  es.addEventListener("user_status", async () => {
    if (!adminPanel.hidden) {
      await loadAdminState();
    }
  });

  es.addEventListener("message", async (e) => {
    if (adminPanel.hidden) return;
    await loadAdminState();
    try {
      const payload = JSON.parse(e.data || "{}");
      if (
        currentReviewUserId &&
        (payload.senderId === currentReviewUserId || payload.recipientId === currentReviewUserId)
      ) {
        const otherId =
          payload.senderId === currentReviewUserId ? payload.recipientId : payload.senderId;
        if (currentReviewPartnerId && currentReviewPartnerId === otherId) {
          await openReviewMessages(currentReviewUserId, otherId, { silent: true });
        } else if (!currentReviewPartnerId) {
          await openReviewConversations(currentReviewUserId, { silent: true });
        }
      }
    } catch {
      // ignorovat chybný payload
    }
  });
}

loadAdminState();
connectAdminEvents();
