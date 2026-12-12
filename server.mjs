import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express from "express";

const app = express();
const PORT = Number(process.env.PORT || 3000);
const ROOT_DIR = process.cwd();
const DATA_DIR = path.join(ROOT_DIR, "data");
const DB_FILE = path.join(DATA_DIR, "fschat-db.json");

const JSONBIN_BIN_ID = (process.env.JSONBIN_BIN_ID || "").trim();
const JSONBIN_API_KEY = (process.env.JSONBIN_API_KEY || "").trim();
const USE_REMOTE_DB = Boolean(JSONBIN_BIN_ID && JSONBIN_API_KEY);

fs.mkdirSync(DATA_DIR, { recursive: true });

const SETUP_KEY =
  process.env.FSCHAT_SETUP_KEY ||
  (() => {
    const key = crypto.randomBytes(6).toString("hex");
    console.log("=========================================");
    console.log("Jednorázový zřizovací klíč správce:", key);
    console.log("=========================================");
    return key;
  })();

app.use(express.json({ limit: "6mb" }));

// --- ŽIVÉ UDÁLOSTI (SSE) ---
const sseClients = new Set();

function broadcastEvent(eventName, payload = {}) {
  const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(data);
    } catch {
      sseClients.delete(client);
    }
  }
}

app.get("/api/events", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  res.write("event: connected\ndata: {}\n\n");
  sseClients.add(res);

  const keepAlive = setInterval(() => {
    try {
      res.write(": ping\n\n");
    } catch {
      clearInterval(keepAlive);
      sseClients.delete(res);
    }
  }, 20000);

  req.on("close", () => {
    clearInterval(keepAlive);
    sseClients.delete(res);
  });
});

// --- DATABÁZE (PAMĚŤ + JSONBIN.IO / LOKÁLNÍ ZÁLOHA) ---
let memoryDb = {
  users: [],
  messages: [],
  auditLogs: [],
  sessions: {}
};

let saveQueue = Promise.resolve();

async function initDb() {
  if (USE_REMOTE_DB) {
    try {
      const res = await fetch(`https://api.jsonbin.io/v3/b/${JSONBIN_BIN_ID}/latest`, {
        headers: { "X-Master-Key": JSONBIN_API_KEY }
      });
      if (res.ok) {
        const json = await res.json();
        const record = json.record || {};
        memoryDb = {
          users: Array.isArray(record.users) ? record.users : [],
          messages: Array.isArray(record.messages) ? record.messages : [],
          auditLogs: Array.isArray(record.auditLogs) ? record.auditLogs : [],
          sessions: record.sessions && typeof record.sessions === "object" ? record.sessions : {}
        };
        console.log("Databáze úspěšně načtena z JSONBin.io");
        return;
      }
      console.error("Chyba načtení z JSONBin.io:", res.status);
    } catch (err) {
      console.error("Nelze se připojit k JSONBin.io:", err.message);
    }
  }

  if (fs.existsSync(DB_FILE)) {
    memoryDb = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  } else {
    fs.writeFileSync(DB_FILE, JSON.stringify(memoryDb, null, 2), "utf8");
  }
}

function loadDb() {
  return memoryDb;
}

function saveDb(db) {
  memoryDb = db;
  const snapshot = JSON.stringify(db);

  saveQueue = saveQueue
    .then(async () => {
      if (USE_REMOTE_DB) {
        const res = await fetch(`https://api.jsonbin.io/v3/b/${JSONBIN_BIN_ID}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            "X-Master-Key": JSONBIN_API_KEY
          },
          body: snapshot
        });
        if (!res.ok) {
          console.error("Chyba zápisu do JSONBin.io:", res.status);
        }
      } else {
        fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), "utf8");
      }
    })
    .catch((err) => {
      console.error("Chyba ukládání databáze:", err.message);
    });
}

// --- POMOCNÉ FUNKCE ---
function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(":")) return false;
  const [salt, originalHex] = stored.split(":");
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, "hex");
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  return Object.fromEntries(
    header
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const idx = part.indexOf("=");
        return idx === -1 ? [part, ""] : [part.slice(0, idx), decodeURIComponent(part.slice(idx + 1))];
      })
  );
}

function getCurrentUser(req, db) {
  const cookies = parseCookies(req);
  const token = cookies.fschat_session;
  if (!token || !db.sessions[token]) return null;
  const userId = db.sessions[token];
  return db.users.find((u) => u.id === userId) || null;
}

function validateAvatarDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const match = dataUrl.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  const buffer = Buffer.from(match[2], "base64");
  if (buffer.length > 2 * 1024 * 1024) {
    throw new Error("Obrázek je větší než 2 MB.");
  }
  return dataUrl;
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl || null,
    role: user.role || "user",
    status: user.status || "pending",
    createdAt: user.createdAt,
    lastNameChangeAt: user.lastNameChangeAt || null
  };
}

function addAudit(db, actor, action, details) {
  db.auditLogs.unshift({
    id: crypto.randomUUID(),
    actorId: actor ? actor.id : null,
    actorUsername: actor ? actor.username : "system",
    action,
    details,
    createdAt: new Date().toISOString()
  });
  db.auditLogs = db.auditLogs.slice(0, 200);
}

// --- AUTH & SESSION ---
app.get("/api/session", (req, res) => {
  const db = loadDb();
  const user = getCurrentUser(req, db);
  res.json({ user: user ? publicUser(user) : null });
});

app.post("/api/login", (req, res) => {
  const db = loadDb();
  const username = String(req.body?.username || "").trim().toLowerCase();
  const password = String(req.body?.password || "");

  const user = db.users.find((u) => u.username.toLowerCase() === username);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: "Neplatné uživatelské jméno nebo heslo." });
  }
  if (user.status !== "approved") {
    return res.status(403).json({ error: "Účet zatím neschválil administrátor." });
  }

  const token = crypto.randomBytes(24).toString("hex");
  db.sessions[token] = user.id;
  saveDb(db);

  res.cookie("fschat_session", token, { httpOnly: true, sameSite: "lax", path: "/" });
  res.json({ user: publicUser(user) });
});

app.post("/api/logout", (req, res) => {
  const db = loadDb();
  const cookies = parseCookies(req);
  if (cookies.fschat_session && db.sessions[cookies.fschat_session]) {
    delete db.sessions[cookies.fschat_session];
    saveDb(db);
  }
  res.clearCookie("fschat_session", { path: "/" });
  res.json({ ok: true });
});

// --- SIGNUP ---
app.post("/api/signup", (req, res) => {
  const db = loadDb();
  const displayName = String(req.body?.displayName || "").trim();
  const username = String(req.body?.username || "").trim();
  const password = String(req.body?.password || "");
  const avatarDataUrl = req.body?.avatarDataUrl || null;

  if (!displayName || displayName.length > 40) {
    return res.status(400).json({ error: "Zadejte platné zobrazované jméno (max. 40 znaků)." });
  }
  if (!/^[A-Za-z0-9._]{3,24}$/.test(username)) {
    return res.status(400).json({ error: "Uživatelské jméno musí mít 3–24 znaků (A-Z, 0-9, ., _)." });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: "Heslo musí mít alespoň 6 znaků." });
  }
  if (db.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
    return res.status(409).json({ error: "Toto uživatelské jméno už je obsazené." });
  }

  let avatarUrl = null;
  try {
    avatarUrl = validateAvatarDataUrl(avatarDataUrl);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const newUser = {
    id: crypto.randomUUID(),
    displayName,
    username,
    passwordHash: hashPassword(password),
    avatarUrl,
    role: "user",
    status: "pending",
    createdAt: new Date().toISOString(),
    lastNameChangeAt: null
  };

  db.users.push(newUser);
  addAudit(db, newUser, "SIGNUP_REQUEST", `Nová žádost o účet @${username}`);
  saveDb(db);

  broadcastEvent("signup", { userId: newUser.id, username: newUser.username });
  res.status(201).json({ ok: true, user: publicUser(newUser) });
});

// --- USERS & CHAT ---
app.get("/api/users", (req, res) => {
  const db = loadDb();
  const me = getCurrentUser(req, db);
  if (!me || me.status !== "approved") {
    return res.status(401).json({ error: "Nejste přihlášen." });
  }
  const q = String(req.query?.q || "").trim().toLowerCase();
  const users = db.users
    .filter((u) => u.id !== me.id && u.status === "approved")
    .filter((u) => !q || u.username.toLowerCase().includes(q) || u.displayName.toLowerCase().includes(q))
    .map(publicUser);
  res.json({ users });
});

app.get("/api/conversations", (req, res) => {
  const db = loadDb();
  const me = getCurrentUser(req, db);
  if (!me || me.status !== "approved") {
    return res.status(401).json({ error: "Nejste přihlášen." });
  }

  const partnersMap = new Map();
  for (const m of db.messages) {
    if (m.senderId === me.id || m.recipientId === me.id) {
      const otherId = m.senderId === me.id ? m.recipientId : m.senderId;
      const existing = partnersMap.get(otherId);
      if (!existing || new Date(m.createdAt) > new Date(existing.lastMessageAt)) {
        partnersMap.set(otherId, {
          lastMessage: m.text,
          lastMessageAt: m.createdAt
        });
      }
    }
  }

  const conversations = [];
  for (const [otherId, info] of partnersMap.entries()) {
    const other = db.users.find((u) => u.id === otherId);
    if (!other) continue;
    conversations.push({
      user: publicUser(other),
      lastMessage: info.lastMessage,
      lastMessageAt: info.lastMessageAt
    });
  }

  conversations.sort((a, b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt));
  res.json({ conversations });
});

app.get("/api/messages", (req, res) => {
  const db = loadDb();
  const me = getCurrentUser(req, db);
  if (!me || me.status !== "approved") {
    return res.status(401).json({ error: "Nejste přihlášen." });
  }
  const withUserId = String(req.query?.withUserId || "");
  if (!withUserId) return res.status(400).json({ error: "Chybí withUserId." });

  const messages = db.messages.filter(
    (m) =>
      (m.senderId === me.id && m.recipientId === withUserId) ||
      (m.senderId === withUserId && m.recipientId === me.id)
  );
  res.json({ messages });
});

app.post("/api/messages", (req, res) => {
  const db = loadDb();
  const me = getCurrentUser(req, db);
  if (!me || me.status !== "approved") {
    return res.status(401).json({ error: "Nejste přihlášen." });
  }
  const recipientId = String(req.body?.recipientId || "");
  const text = String(req.body?.text || "").trim();

  if (!recipientId || !text) {
    return res.status(400).json({ error: "Vyberte příjemce a napište zprávu." });
  }
  if (text.length > 2000) {
    return res.status(400).json({ error: "Zpráva je příliš dlouhá (max. 2000 znaků)." });
  }

  const recipient = db.users.find((u) => u.id === recipientId && u.status === "approved");
  if (!recipient) {
    return res.status(404).json({ error: "Příjemce neexistuje nebo není schválen." });
  }

  const msg = {
    id: crypto.randomUUID(),
    senderId: me.id,
    recipientId: recipient.id,
    text,
    createdAt: new Date().toISOString()
  };

  db.messages.push(msg);
  saveDb(db);

  broadcastEvent("message", {
    messageId: msg.id,
    senderId: msg.senderId,
    recipientId: msg.recipientId
  });
  res.status(201).json({ message: msg });
});

// --- PROFIL (ZMĚNA PROFILOVKY + JMÉNA 1X ZA 24H) ---
app.post("/api/profile", (req, res) => {
  const db = loadDb();
  const me = getCurrentUser(req, db);
  if (!me || me.status !== "approved") {
    return res.status(401).json({ error: "Nejste přihlášen." });
  }

  const user = db.users.find((u) => u.id === me.id);
  if (!user) {
    return res.status(404).json({ error: "Uživatel nenalezen." });
  }

  const hasDisplayName = typeof req.body?.displayName === "string";
  const hasAvatar = Object.prototype.hasOwnProperty.call(req.body || {}, "avatarDataUrl");

  if (hasDisplayName) {
    const nextName = req.body.displayName.trim();
    if (!nextName || nextName.length > 40) {
      return res.status(400).json({ error: "Zobrazované jméno musí mít 1–40 znaků." });
    }
    if (nextName !== user.displayName) {
      const cooldownMs = 24 * 60 * 60 * 1000;
      const lastChange = user.lastNameChangeAt ? new Date(user.lastNameChangeAt).getTime() : 0;
      const diff = Date.now() - lastChange;
      if (lastChange && diff < cooldownMs) {
        const hoursLeft = Math.ceil((cooldownMs - diff) / (60 * 60 * 1000));
        return res.status(429).json({
          error: `Jméno lze změnit jen jednou za 24 hodin. Zkuste to zhruba za ${hoursLeft} h.`
        });
      }
      user.displayName = nextName;
      user.lastNameChangeAt = new Date().toISOString();
    }
  }

  if (hasAvatar) {
    try {
      user.avatarUrl = req.body.avatarDataUrl ? validateAvatarDataUrl(req.body.avatarDataUrl) : null;
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  saveDb(db);
  broadcastEvent("user_status", { userId: user.id, status: user.status });
  res.json({
    ok: true,
    user: publicUser(user)
  });
});

// --- ADMIN ---
app.get("/api/admin/state", (req, res) => {
  const db = loadDb();
  const hasAdmin = db.users.some((u) => u.role === "admin");
  const adminUser = getCurrentUser(req, db);
  const isAdmin = Boolean(adminUser && adminUser.role === "admin" && adminUser.status === "approved");

  if (!hasAdmin) {
    return res.json({ needsSetup: true, authenticated: false });
  }
  if (!isAdmin) {
    return res.json({ needsSetup: false, authenticated: false });
  }

  res.json({
    needsSetup: false,
    authenticated: true,
    admin: publicUser(adminUser),
    users: db.users.map(publicUser),
    auditLogs: db.auditLogs
  });
});

app.post("/api/admin/setup", (req, res) => {
  const db = loadDb();
  const hasAdmin = db.users.some((u) => u.role === "admin");
  if (hasAdmin) {
    return res.status(400).json({ error: "Účet správce už existuje." });
  }

  const setupKey = String(req.body?.setupKey || "").trim();
  const username = String(req.body?.username || "").trim();
  const displayName = String(req.body?.displayName || "").trim();
  const password = String(req.body?.password || "");
  const avatarDataUrl = req.body?.avatarDataUrl || null;

  if (setupKey !== SETUP_KEY) {
    return res.status(403).json({ error: "Neplatný jednorázový zřizovací klíč." });
  }
  if (!/^[A-Za-z0-9._]{3,24}$/.test(username) || !displayName || password.length < 6) {
    return res.status(400).json({ error: "Zkontrolujte jméno, uživatelské jméno a heslo (min. 6 znaků)." });
  }

  let avatarUrl = null;
  try {
    avatarUrl = validateAvatarDataUrl(avatarDataUrl);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const admin = {
    id: crypto.randomUUID(),
    username,
    displayName,
    passwordHash: hashPassword(password),
    avatarUrl,
    role: "admin",
    status: "approved",
    createdAt: new Date().toISOString(),
    lastNameChangeAt: null
  };

  db.users.push(admin);
  addAudit(db, admin, "ADMIN_SETUP", `Vytvořen první účet správce @${username}`);

  const token = crypto.randomBytes(24).toString("hex");
  db.sessions[token] = admin.id;
  saveDb(db);

  res.cookie("fschat_session", token, { httpOnly: true, sameSite: "lax", path: "/" });
  broadcastEvent("user_status", { userId: admin.id, status: admin.status });
  res.json({ ok: true, admin: publicUser(admin) });
});

app.post("/api/admin/users/:id/status", (req, res) => {
  const db = loadDb();
  const adminUser = getCurrentUser(req, db);
  if (!adminUser || adminUser.role !== "admin") {
    return res.status(403).json({ error: "Pouze pro administrátora." });
  }

  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) return res.status(404).json({ error: "Uživatel nenalezen." });

  const status = String(req.body?.status || "");
  if (!["approved", "rejected", "pending"].includes(status)) {
    return res.status(400).json({ error: "Neplatný stav." });
  }

  target.status = status;
  addAudit(db, adminUser, "USER_STATUS", `Změněn stav @${target.username} na ${status}`);
  saveDb(db);

  broadcastEvent("user_status", { userId: target.id, status: target.status });
  res.json({ ok: true, user: publicUser(target) });
});

app.get("/api/admin/review", (req, res) => {
  const db = loadDb();
  const adminUser = getCurrentUser(req, db);
  if (!adminUser || adminUser.role !== "admin") {
    return res.status(403).json({ error: "Pouze pro administrátora." });
  }

  const userId = String(req.query?.userId || "");
  const partnerId = String(req.query?.partnerId || "");
  const targetUser = db.users.find((u) => u.id === userId);
  if (!targetUser) return res.status(404).json({ error: "Uživatel nenalezen." });

  if (!partnerId) {
    const partnerIds = new Set();
    for (const m of db.messages) {
      if (m.senderId === userId) partnerIds.add(m.recipientId);
      if (m.recipientId === userId) partnerIds.add(m.senderId);
    }
    const partners = [...partnerIds]
      .map((id) => db.users.find((u) => u.id === id))
      .filter(Boolean)
      .map(publicUser);

    addAudit(db, adminUser, "REVIEW_CONVERSATIONS", `Správce zobrazil seznam konverzací uživatele @${targetUser.username}`);
    saveDb(db);
    return res.json({ targetUser: publicUser(targetUser), partners });
  }

  const partnerUser = db.users.find((u) => u.id === partnerId);
  const thread = db.messages.filter(
    (m) =>
      (m.senderId === userId && m.recipientId === partnerId) ||
      (m.senderId === partnerId && m.recipientId === userId)
  );

  addAudit(
    db,
    adminUser,
    "REVIEW_MESSAGES",
    `Správce otevřel zprávy mezi @${targetUser.username} a @${partnerUser ? partnerUser.username : partnerId}`
  );
  saveDb(db);

  res.json({
    targetUser: publicUser(targetUser),
    partnerUser: partnerUser ? publicUser(partnerUser) : null,
    messages: thread
  });
});

app.use(express.static(ROOT_DIR));

await initDb();
app.listen(PORT, () => {
  console.log(`FSChat běží na http://localhost:${PORT} (${USE_REMOTE_DB ? "JSONBin.io" : "lokální JSON"})`);
});
