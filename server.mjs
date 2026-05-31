/**
 * Campus Connect Annaba — Dev Server v2.1
 * Node.js HTTP server + SQLite (better-sqlite3)
 * ─────────────────────────────────────────
 * Pages : /, /login, /register, /dashboard, /profile, /search,
 *         /messages, /orientation, /filiere, /filiere-detail,
 *         /forum, /marketplace, /product, /sell, /admin
 *
 * API Orientation:
 *   GET  /api/health
 *   GET  /api/stats
 *   GET  /api/domaines
 *   GET  /api/formations[?q=&domaine=&limit=&offset=]
 *   GET  /api/formations/:id
 *   GET  /api/search?q=
 *
 * API Social:
 *   POST /api/auth/register   { fullname, email, password, faculty, specialty }
 *   POST /api/auth/login      { email, password }
 *   GET  /api/auth/me         (header: x-user-id: N)
 *
 *   GET  /api/posts[?limit=&offset=&user_id=]
 *   POST /api/posts           { user_id, content, tags }
 *   POST /api/posts/:id/like  { user_id }
 *   DELETE /api/posts/:id/like { user_id }
 *
 *   GET  /api/marketplace[?q=&category=&listing_type=&sort=&limit=&offset=]
 *   POST /api/marketplace     { user_id, title, price, category, description, condition, listing_type, contact_phone, location }
 *   GET  /api/marketplace/:id
 *   DELETE /api/marketplace/:id   (header: x-user-id: N)
 *
 *   GET  /api/messages?with=USER_ID   (header: x-user-id: N)
 *   POST /api/messages                { sender_id, receiver_id, message_text }
 *   GET  /api/conversations           (header: x-user-id: N)
 *
 *   GET  /api/users[?q=]
 *   GET  /api/users/:id
 *   PUT  /api/users/:id
 *   GET  /api/users/:id/products
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const DB_PATH = path.join(__dirname, 'webapp.db');
const PORT = 3000;

// ── Open DB (read-write for social features) ──
const db = new Database(DB_PATH);
db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');
console.log('🗄️  Base de données : webapp.db connectée (lecture/écriture)');

// ── Runtime schema guards ──
function addColumnIfMissing(tableName, columnName, columnDef) {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all();
  const exists = columns.some((column) => column.name === columnName);
  if (!exists) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDef}`);
    console.log(`➕ Colonne ajoutée automatiquement: ${tableName}.${columnName}`);
  }
}

addColumnIfMissing('users', 'phone', 'TEXT DEFAULT NULL');
addColumnIfMissing('users', 'avatar_initials', 'TEXT DEFAULT NULL');
addColumnIfMissing('users', 'role', `TEXT NOT NULL DEFAULT 'student' CHECK(role IN ('student', 'admin', 'moderator'))`);
addColumnIfMissing('users', 'account_status', `TEXT NOT NULL DEFAULT 'active' CHECK(account_status IN ('active', 'pending', 'banned'))`);
addColumnIfMissing('users', 'last_seen_at', 'TEXT DEFAULT NULL');
addColumnIfMissing(
  'marketplace_products',
  'listing_type',
  `TEXT DEFAULT 'autre' CHECK(listing_type IN ('livre', 'cours', 'materiel', 'service', 'autre'))`
);
addColumnIfMissing('marketplace_products', 'contact_phone', 'TEXT DEFAULT NULL');
addColumnIfMissing('marketplace_products', 'location', 'TEXT DEFAULT NULL');
addColumnIfMissing(
  'marketplace_products',
  'status',
  `TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'sold', 'hidden'))`
);
// ── Runtime table guards ──
db.exec(`
  CREATE TABLE IF NOT EXISTS friendships (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    addressee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(requester_id, addressee_id)
  );
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    from_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    type TEXT NOT NULL DEFAULT 'friend_request',
    message TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    ref_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS forum_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT,
    tags TEXT,
    status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
    votes INTEGER NOT NULL DEFAULT 0,
    views INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS forum_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL REFERENCES forum_posts(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    is_best_answer INTEGER NOT NULL DEFAULT 0,
    votes INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// ── MIME types ──
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// ── Page routes ──
const ROUTES = {
  '/': 'index.html',
  '/login': 'login.html',
  '/register': 'register.html',
  '/dashboard': 'dashboard.html',
  '/profile': 'profile.html',
  '/search': 'search.html',
  '/messages': 'messages.html',
  '/orientation': 'orientation.html',
  '/filiere': 'filiere.html',
  '/filiere-detail': 'filiere-detail.html',
  '/forum': 'forum.html',
  '/marketplace': 'marketplace.html',
  '/product': 'product.html',
  '/sell': 'sell.html',
  '/admin': 'admin.html',
};

const VALID_LISTING_TYPES = new Set(['livre', 'cours', 'materiel', 'service', 'autre']);
const ADMIN_EMAIL = 'dihaannaba@univ-annaba.dz';
const ADMIN_PASSWORD = 'diha123.';
const LEGACY_ADMIN_PASSWORD = 'dhia123.';
const AUTH_SECRET = 'campus_connect_annaba_auth_v2';
const USER_PUBLIC_SELECT = `
  id,
  fullname,
  email,
  faculty,
  specialty,
  avatar,
  avatar_initials,
  bio,
  phone,
  role,
  account_status,
  last_seen_at,
  created_at
`;
const MARKETPLACE_SELECT = `
  mp.id,
  mp.user_id,
  mp.title,
  mp.price,
  mp.category,
  mp.image_url,
  mp.description,
  mp.condition,
  mp.listing_type,
  mp.contact_phone,
  mp.location,
  mp.status,
  mp.created_at,
  u.id AS seller_id,
  u.fullname AS seller_name,
  u.faculty AS seller_faculty,
  u.specialty AS seller_specialty,
  u.avatar AS seller_avatar,
  u.avatar_initials AS seller_avatar_initials
`;

ensureAdminAccount();

// ══════════════════════════════════════════════════════
// UTILS
// ══════════════════════════════════════════════════════

async function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => data += chunk);
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', reject);
  });
}

function json(res, data, status = 200) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-user-id, x-auth-token',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

/** Simple password hash (SHA-256 + salt) — pour dev */
function hashPassword(password) {
  const salt = 'campus_connect_annaba_2024';
  return crypto.createHash('sha256').update(password + salt).digest('hex');
}

function verifyPassword(password, hash) {
  if (hash === '$demo$password123') return password === 'password123';
  return hashPassword(password) === hash;
}

function signAuthPayload(encodedPayload) {
  return crypto.createHmac('sha256', AUTH_SECRET).update(encodedPayload).digest('hex');
}

function createAuthToken(user) {
  const payload = Buffer.from(JSON.stringify({
    id: user.id,
    email: user.email,
    role: user.role || 'student',
    issued_at: Date.now()
  })).toString('base64url');
  return `${payload}.${signAuthPayload(payload)}`;
}

function getUserFromAuthToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  if (signAuthPayload(payload) !== signature) return null;

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!decoded?.id) return null;
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(decoded.id);
    if (!user || String(user.email).toLowerCase() !== String(decoded.email || '').toLowerCase()) return null;
    if ((user.role || 'student') !== (decoded.role || 'student')) return null;
    if (user.account_status === 'banned') return null;
    return user;
  } catch {
    return null;
  }
}

function getRequestUser(req, { allowUserIdHeader = true } = {}) {
  const authToken = cleanText(req.headers['x-auth-token']);
  if (authToken) {
    const tokenUser = getUserFromAuthToken(authToken);
    if (tokenUser) return tokenUser;
  }
  if (allowUserIdHeader) {
    const userId = parseInt(req.headers['x-user-id'] || '0', 10);
    if (userId) {
      return db.prepare('SELECT * FROM users WHERE id = ?').get(userId) || null;
    }
  }
  return null;
}

function requireAdmin(req, res) {
  const user = getRequestUser(req, { allowUserIdHeader: false });
  if (!user) {
    json(res, { error: 'Authentification administrateur requise' }, 401);
    return null;
  }
  if ((user.role || 'student') !== 'admin') {
    json(res, { error: 'Accès administrateur refusé' }, 403);
    return null;
  }
  if (user.account_status === 'banned') {
    json(res, { error: 'Compte administrateur suspendu' }, 403);
    return null;
  }
  return user;
}

function ensureAdminAccount() {
  const existing = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(ADMIN_EMAIL);
  if (!existing) {
    db.prepare(`
      INSERT INTO users (
        fullname, email, password, faculty, specialty, bio, avatar_initials, role, account_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'Administration Campus Connect',
      ADMIN_EMAIL,
      hashPassword(ADMIN_PASSWORD),
      'Administration',
      'Super Admin',
      'Compte administrateur principal de Campus Connect Annaba',
      'AD',
      'admin',
      'active'
    );
    console.log(`🔐 Compte admin initialisé: ${ADMIN_EMAIL}`);
    return;
  }

  db.prepare(`
    UPDATE users
    SET role = 'admin', account_status = 'active', avatar_initials = COALESCE(avatar_initials, 'AD')
    WHERE lower(email) = lower(?)
  `).run(ADMIN_EMAIL);
}

/** Format relative time in French */
function timeAgo(dateStr) {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diff = Math.floor((now - then) / 1000);
  if (diff < 60) return 'à l\'instant';
  if (diff < 3600) return `il y a ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `il y a ${Math.floor(diff / 3600)} h`;
  if (diff < 2592000) return `il y a ${Math.floor(diff / 86400)} j`;
  return new Date(dateStr).toLocaleDateString('fr-DZ');
}

function cleanText(value, fallback = '') {
  if (value === undefined || value === null) return fallback;
  return String(value).trim();
}

function normalizeListingType(value) {
  const normalized = cleanText(value, 'autre').toLowerCase();
  return VALID_LISTING_TYPES.has(normalized) ? normalized : 'autre';
}

function computeInitials(fullname = '') {
  const parts = String(fullname)
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return 'CC';
  return parts.map(part => part[0]).join('').slice(0, 3).toUpperCase();
}

function formatMarketplaceRow(product) {
  return {
    ...product,
    time_ago: timeAgo(product.created_at)
  };
}

function countAcceptedConnections(userId) {
  return db.prepare(`
    SELECT COUNT(*) as c FROM friendships
    WHERE status = 'accepted' AND (requester_id = ? OR addressee_id = ?)
  `).get(userId, userId).c;
}

function formatPostRow(post, currentUserId = 0) {
  return {
    ...post,
    tags: post.tags ? post.tags.split(',').map(tag => tag.trim()).filter(Boolean) : [],
    time_ago: timeAgo(post.created_at),
    liked_by_me: currentUserId
      ? !!db.prepare('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?').get(post.id, currentUserId)
      : false
  };
}

// ══════════════════════════════════════════════════════
// ORIENTATION API
// ══════════════════════════════════════════════════════

function apiHealth(req, res) {
  json(res, {
    status: 'ok',
    platform: 'Campus Connect Annaba',
    version: '2.1.0',
    db: 'connected',
    tables: {
      orientation: db.prepare('SELECT COUNT(*) as c FROM filieres').get().c + ' filières',
      users: db.prepare('SELECT COUNT(*) as c FROM users').get().c + ' utilisateurs',
      posts: db.prepare('SELECT COUNT(*) as c FROM posts').get().c + ' posts',
      marketplace: db.prepare('SELECT COUNT(*) as c FROM marketplace_products').get().c + ' produits',
    }
  });
}

function apiStats(req, res) {
  const filieres = db.prepare('SELECT COUNT(*) as c FROM filieres').get().c;
  const modules = db.prepare('SELECT COUNT(*) as c FROM modules').get().c;
  const users = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
  const ads = db.prepare('SELECT COUNT(*) as c FROM marketplace_products').get().c;
  const posts = db.prepare('SELECT COUNT(*) as c FROM posts').get().c;
  json(res, { students: users || 32547, ads, messages: 5634, filieres, modules, posts });
}

function apiDomaines(req, res) {
  const domaines = db.prepare(`
    SELECT d.id, d.nom, COUNT(DISTINCT f.id) as nb_filieres
    FROM domaines d
    LEFT JOIN filieres f ON f.domaine_id = d.id
    GROUP BY d.id ORDER BY d.nom
  `).all();
  json(res, domaines);
}

function apiFormations(req, res, url) {
  const q = cleanText(url.searchParams.get('q'));
  const domaineId = cleanText(url.searchParams.get('domaine'));
  const limit = parseInt(url.searchParams.get('limit') || '50', 10);
  const offset = parseInt(url.searchParams.get('offset') || '0', 10);

  const where = [];
  const params = [];
  if (q) {
    where.push(`(f.nom LIKE ? OR d.nom LIKE ? OR sp.nom LIKE ? OR m.nom LIKE ?)`);
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  if (domaineId) {
    where.push('f.domaine_id = ?');
    params.push(domaineId);
  }

  const wc = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const filieres = db.prepare(`
    SELECT DISTINCT f.id, f.nom, f.description, f.debouches,
      d.nom AS domaine, dept.nom AS departement, d.id AS domaine_id
    FROM filieres f
    JOIN domaines d ON d.id = f.domaine_id
    JOIN departements dept ON dept.id = f.departement_id
    LEFT JOIN specialites sp ON sp.filiere_id = f.id
    LEFT JOIN modules m ON m.filiere_id = f.id
    ${wc} ORDER BY d.nom, f.nom LIMIT ? OFFSET ?
  `).all(...params, limit, offset);

  const withDetails = filieres.map(filiere => ({
    ...filiere,
    debouches: JSON.parse(filiere.debouches || '[]'),
    specialites: db.prepare('SELECT nom FROM specialites WHERE filiere_id = ?').all(filiere.id).map(item => item.nom),
    niveaux: db.prepare(`SELECT DISTINCT n.nom FROM niveaux n JOIN modules m ON m.niveau_id = n.id WHERE m.filiere_id = ? ORDER BY n.nom`).all(filiere.id).map(item => item.nom),
    nb_modules: db.prepare('SELECT COUNT(*) as c FROM modules WHERE filiere_id = ?').get(filiere.id).c
  }));

  const total = db.prepare(`
    SELECT COUNT(DISTINCT f.id) as c FROM filieres f
    JOIN domaines d ON d.id = f.domaine_id
    LEFT JOIN specialites sp ON sp.filiere_id = f.id
    LEFT JOIN modules m ON m.filiere_id = f.id ${wc}
  `).get(...params).c;

  json(res, { formations: withDetails, total, query: q });
}

function apiFormationDetail(req, res, id) {
  const formation = db.prepare(`
    SELECT f.id, f.nom, f.description, f.debouches,
      d.nom AS domaine, dept.nom AS departement, d.id AS domaine_id
    FROM filieres f
    JOIN domaines d ON d.id = f.domaine_id
    JOIN departements dept ON dept.id = f.departement_id
    WHERE f.id = ?
  `).get(id);
  if (!formation) return json(res, { error: 'Formation introuvable' }, 404);

  const specialites = db.prepare('SELECT nom FROM specialites WHERE filiere_id = ? ORDER BY nom').all(id).map(item => item.nom);
  const modulesRaw = db.prepare(`
    SELECT n.nom AS niveau, m.nom AS module
    FROM modules m
    JOIN niveaux n ON n.id = m.niveau_id
    WHERE m.filiere_id = ?
    ORDER BY n.nom, m.nom
  `).all(id);

  const modules = {};
  for (const row of modulesRaw) {
    if (!modules[row.niveau]) modules[row.niveau] = [];
    modules[row.niveau].push(row.module);
  }

  const similaires = db.prepare(`
    SELECT f.id, f.nom, dept.nom AS departement
    FROM filieres f
    JOIN departements dept ON dept.id = f.departement_id
    WHERE f.domaine_id = ? AND f.id != ?
    LIMIT 4
  `).all(formation.domaine_id, id);

  json(res, {
    ...formation,
    debouches: JSON.parse(formation.debouches || '[]'),
    specialites,
    modules,
    similaires,
    nb_modules: modulesRaw.length,
    nb_niveaux: Object.keys(modules).length
  });
}

function apiSearch(req, res, url) {
  const q = cleanText(url.searchParams.get('q'));
  if (!q) return json(res, { results: [] });
  const like = `%${q}%`;
  const results = db.prepare(`
    SELECT DISTINCT f.id, f.nom AS filiere, d.nom AS domaine, dept.nom AS departement, f.description
    FROM filieres f
    JOIN domaines d ON d.id = f.domaine_id
    JOIN departements dept ON dept.id = f.departement_id
    LEFT JOIN specialites sp ON sp.filiere_id = f.id
    LEFT JOIN modules m ON m.filiere_id = f.id
    WHERE f.nom LIKE ? OR d.nom LIKE ? OR dept.nom LIKE ? OR sp.nom LIKE ? OR m.nom LIKE ?
    ORDER BY f.nom
    LIMIT 20
  `).all(like, like, like, like, like);
  json(res, { results, query: q, total: results.length });
}

// ══════════════════════════════════════════════════════
// AUTH API
// ══════════════════════════════════════════════════════

async function apiRegister(req, res) {
  const body = await readBody(req);
  const fullname = cleanText(body.fullname);
  const email = cleanText(body.email);
  const password = cleanText(body.password);
  const faculty = cleanText(body.faculty);
  const specialty = cleanText(body.specialty);
  const bio = cleanText(body.bio) || null;

  if (!fullname || !email || !password || !faculty || !specialty) {
    return json(res, { error: 'Champs requis manquants (fullname, email, password, faculty, specialty)' }, 400);
  }
  if (password.length < 8) {
    return json(res, { error: 'Le mot de passe doit faire au moins 8 caractères' }, 400);
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) return json(res, { error: 'Cet email est déjà utilisé' }, 409);

  try {
    const result = db.prepare(`
      INSERT INTO users (fullname, email, password, faculty, specialty, bio, avatar_initials)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(fullname, email, hashPassword(password), faculty, specialty, bio, computeInitials(fullname));

    const user = db.prepare(`SELECT ${USER_PUBLIC_SELECT} FROM users WHERE id = ?`).get(result.lastInsertRowid);
    json(res, { success: true, message: 'Compte créé avec succès !', user, auth_token: createAuthToken(user) }, 201);
  } catch {
    json(res, { error: 'Erreur lors de la création du compte' }, 500);
  }
}

async function apiLogin(req, res) {
  const body = await readBody(req);
  const email = cleanText(body.email).toLowerCase();
  let password = cleanText(body.password);

  if (!email || !password) return json(res, { error: 'Email et mot de passe requis' }, 400);

  const user = db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)').get(email);
  if (!user) {
    return json(res, { error: 'Email ou mot de passe incorrect' }, 401);
  }

  if (email === ADMIN_EMAIL && password === LEGACY_ADMIN_PASSWORD) {
    password = ADMIN_PASSWORD;
  }

  if (!verifyPassword(password, user.password)) {
    return json(res, { error: 'Email ou mot de passe incorrect' }, 401);
  }

  if (user.account_status === 'banned') {
    return json(res, { error: 'Votre compte est suspendu. Contactez l\'administration.' }, 403);
  }

  db.prepare("UPDATE users SET last_seen_at = datetime('now') WHERE id = ?").run(user.id);
  const safeUser = db.prepare(`SELECT ${USER_PUBLIC_SELECT} FROM users WHERE id = ?`).get(user.id);
  json(res, {
    success: true,
    message: 'Connexion réussie !',
    user: safeUser,
    auth_token: createAuthToken(safeUser)
  });
}

function apiMe(req, res) {
  const requestUser = getRequestUser(req) || null;
  const userId = requestUser?.id || parseInt(req.headers['x-user-id'] || '0', 10);
  if (!userId) return json(res, { error: 'Non authentifié' }, 401);

  const user = db.prepare(`SELECT ${USER_PUBLIC_SELECT} FROM users WHERE id = ?`).get(userId);
  if (!user) return json(res, { error: 'Utilisateur introuvable' }, 404);

  const skills = db.prepare(`
    SELECT s.skill_name FROM skills s
    JOIN user_skills us ON us.skill_id = s.id WHERE us.user_id = ?
  `).all(userId).map(item => item.skill_name);

  json(res, { ...user, skills });
}

// ══════════════════════════════════════════════════════
// POSTS API
// ══════════════════════════════════════════════════════

function apiGetPosts(req, res, url) {
  const limit = parseInt(url.searchParams.get('limit') || '20', 10);
  const offset = parseInt(url.searchParams.get('offset') || '0', 10);
  const currentUserId = parseInt(url.searchParams.get('me') || req.headers['x-user-id'] || '0', 10);
  const authorId = parseInt(url.searchParams.get('user_id') || '0', 10);

  const where = [];
  const params = [];
  if (authorId) {
    where.push('p.user_id = ?');
    params.push(authorId);
  }

  const wc = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const posts = db.prepare(`
    SELECT p.id, p.content, p.tags, p.image_url, p.created_at,
      u.id AS user_id, u.fullname, u.avatar, u.avatar_initials, u.faculty, u.specialty,
      COUNT(DISTINCT pl.id) AS likes_count
    FROM posts p
    JOIN users u ON u.id = p.user_id
    LEFT JOIN post_likes pl ON pl.post_id = p.id
    ${wc}
    GROUP BY p.id
    ORDER BY p.created_at DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);

  const total = db.prepare(`SELECT COUNT(*) as c FROM posts p ${wc}`).get(...params).c;
  json(res, { posts: posts.map(post => formatPostRow(post, currentUserId)), total });
}

async function apiCreatePost(req, res) {
  const body = await readBody(req);
  const userId = parseInt(body.user_id || '0', 10);
  const content = cleanText(body.content);
  const tags = cleanText(body.tags) || null;
  const imageUrl = cleanText(body.image_url) || null;

  if (!userId || !content) return json(res, { error: 'user_id et content requis' }, 400);
  if (content.length < 5) return json(res, { error: 'Le contenu est trop court (5 caractères min)' }, 400);

  const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
  if (!user) return json(res, { error: 'Utilisateur introuvable' }, 404);

  const result = db.prepare(`
    INSERT INTO posts (user_id, content, tags, image_url)
    VALUES (?, ?, ?, ?)
  `).run(userId, content, tags, imageUrl);

  const post = db.prepare(`
    SELECT p.id, p.content, p.tags, p.image_url, p.created_at,
      u.id AS user_id, u.fullname, u.avatar, u.avatar_initials, u.faculty, u.specialty,
      0 AS likes_count
    FROM posts p
    JOIN users u ON u.id = p.user_id
    WHERE p.id = ?
  `).get(result.lastInsertRowid);

  json(res, { success: true, post: formatPostRow(post, userId) }, 201);
}

async function apiLikePost(req, res, postId) {
  const body = await readBody(req);
  const userId = parseInt(body.user_id || '0', 10);
  if (!userId) return json(res, { error: 'user_id requis' }, 400);

  try {
    db.prepare('INSERT INTO post_likes (post_id, user_id) VALUES (?, ?)').run(postId, userId);
    const count = db.prepare('SELECT COUNT(*) as c FROM post_likes WHERE post_id = ?').get(postId).c;
    json(res, { success: true, likes_count: count, liked: true });
  } catch {
    json(res, { error: 'Déjà liké' }, 409);
  }
}

async function apiUnlikePost(req, res, postId) {
  const body = await readBody(req);
  const userId = parseInt(body.user_id || '0', 10);
  if (!userId) return json(res, { error: 'user_id requis' }, 400);

  db.prepare('DELETE FROM post_likes WHERE post_id = ? AND user_id = ?').run(postId, userId);
  const count = db.prepare('SELECT COUNT(*) as c FROM post_likes WHERE post_id = ?').get(postId).c;
  json(res, { success: true, likes_count: count, liked: false });
}


async function apiSendFriendRequest(req, res) {
  const body = await readBody(req);
  const requesterId = parseInt(body.requester_id || '0', 10);
  const addresseeId = parseInt(body.addressee_id || '0', 10);
  if (!requesterId || !addresseeId || requesterId === addresseeId) {
    return json(res, { error: 'Paramètres invalides' }, 400);
  }

  try {
    db.prepare('INSERT INTO friendships (requester_id, addressee_id) VALUES (?, ?)')
      .run(requesterId, addresseeId);
    const requester = db.prepare('SELECT fullname FROM users WHERE id = ?').get(requesterId);
    db.prepare('INSERT INTO notifications (user_id, from_user_id, type, message, ref_id) VALUES (?, ?, ?, ?, ?)')
      .run(
        addresseeId,
        requesterId,
        'friend_request',
        `${requester?.fullname || 'Un étudiant'} vous a envoyé une demande de connexion`,
        requesterId
      );
    json(res, { success: true });
  } catch {
    json(res, { error: 'Demande déjà envoyée ou erreur' }, 409);
  }
}

async function apiRespondFriendship(req, res, notificationId) {
  const userId = parseInt(req.headers['x-user-id'] || '0', 10);
  if (!userId) return json(res, { error: 'Non authentifié' }, 401);

  const body = await readBody(req);
  const action = body.action; // 'accepted' or 'rejected'
  
  if (!['accepted', 'rejected'].includes(action)) {
    return json(res, { error: 'Action invalide' }, 400);
  }

  const notification = db.prepare('SELECT from_user_id FROM notifications WHERE id = ? AND user_id = ?').get(notificationId, userId);
  if (!notification) return json(res, { error: 'Notification introuvable' }, 404);

  const requesterId = notification.from_user_id;

  try {
    db.prepare('UPDATE friendships SET status = ? WHERE requester_id = ? AND addressee_id = ?')
      .run(action, requesterId, userId);
    
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(notificationId);
    
    if (action === 'accepted') {
       const responder = db.prepare('SELECT fullname FROM users WHERE id = ?').get(userId);
       db.prepare('INSERT INTO notifications (user_id, from_user_id, type, message, ref_id) VALUES (?, ?, ?, ?, ?)')
         .run(requesterId, userId, 'friend_request_accepted', `${responder.fullname} a accepté votre demande de connexion`, userId);
    }
    
    json(res, { success: true });
  } catch (err) {
    json(res, { error: 'Erreur lors de la réponse' }, 500);
  }
}

function apiGetNotifications(req, res) {
  const userId = parseInt(req.headers['x-user-id'] || '0', 10);
  if (!userId) return json(res, { error: 'Non authentifié' }, 401);
  const notifs = db.prepare(`
    SELECT n.*, u.fullname AS from_name, u.avatar_initials AS from_initials
    FROM notifications n
    LEFT JOIN users u ON u.id = n.from_user_id
    WHERE n.user_id = ?
    ORDER BY n.created_at DESC LIMIT 30
  `).all(userId);
  const unread = db.prepare('SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0').get(userId).c;
  json(res, { notifications: notifs, unread_count: unread });
}

function apiMarkNotificationsRead(req, res) {
  const requestUser = getRequestUser(req) || null;
  const userId = requestUser?.id || parseInt(req.headers['x-user-id'] || '0', 10);
  if (!userId) return json(res, { error: 'Non authentifié' }, 401);
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(userId);
  json(res, { success: true });
}

function apiUnreadSummary(req, res) {
  const requestUser = getRequestUser(req) || null;
  const userId = requestUser?.id || parseInt(req.headers['x-user-id'] || '0', 10);
  if (!userId) return json(res, { error: 'Non authentifié' }, 401);

  const unreadMessages = db.prepare(`
    SELECT COUNT(*) as c FROM messages
    WHERE receiver_id = ? AND is_read = 0
  `).get(userId).c;
  const unreadNotifications = db.prepare(`
    SELECT COUNT(*) as c FROM notifications
    WHERE user_id = ? AND is_read = 0
  `).get(userId).c;

  json(res, {
    unread_messages: unreadMessages,
    unread_notifications: unreadNotifications
  });
}

function apiGetForumPosts(req, res, url) {
  const tag = cleanText(url.searchParams.get('tag'));
  const status = cleanText(url.searchParams.get('status'));
  const q = cleanText(url.searchParams.get('q'));
  const limit = parseInt(url.searchParams.get('limit') || '20', 10);
  const offset = parseInt(url.searchParams.get('offset') || '0', 10);

  const where = [];
  const params = [];
  if (tag && tag !== 'all') {
    where.push('(fp.tags LIKE ? OR fp.tags = ?)');
    params.push(`%${tag}%`, tag);
  }
  if (status) {
    where.push('fp.status = ?');
    params.push(status);
  }
  if (q) {
    where.push('(fp.title LIKE ? OR fp.body LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }

  const wc = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const posts = db.prepare(`
    SELECT fp.*, u.fullname, u.avatar_initials, u.faculty, u.specialty,
      COUNT(DISTINCT fc.id) AS comment_count
    FROM forum_posts fp
    JOIN users u ON u.id = fp.user_id
    LEFT JOIN forum_comments fc ON fc.post_id = fp.id
    ${wc}
    GROUP BY fp.id
    ORDER BY fp.created_at DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);

  const total = db.prepare(`SELECT COUNT(*) as c FROM forum_posts fp ${wc}`).get(...params).c;
  json(res, {
    posts: posts.map(post => ({
      ...post,
      tags: post.tags ? post.tags.split(',').map(tagName => tagName.trim()).filter(Boolean) : [],
      time_ago: timeAgo(post.created_at)
    })),
    total
  });
}

async function apiCreateForumPost(req, res) {
  const body = await readBody(req);
  const userId = parseInt(body.user_id || '0', 10);
  const title = cleanText(body.title);
  const postBody = cleanText(body.body) || null;
  const tags = cleanText(body.tags) || null;

  if (!userId || !title) return json(res, { error: 'user_id et title requis' }, 400);
  const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
  if (!user) return json(res, { error: 'Utilisateur introuvable' }, 404);

  const result = db.prepare(
    'INSERT INTO forum_posts (user_id, title, body, tags) VALUES (?, ?, ?, ?)'
  ).run(userId, title, postBody, tags);

  const post = db.prepare(`
    SELECT fp.*, u.fullname, u.avatar_initials, u.faculty, u.specialty, 0 AS comment_count
    FROM forum_posts fp JOIN users u ON u.id = fp.user_id WHERE fp.id = ?
  `).get(result.lastInsertRowid);

  json(res, {
    success: true,
    post: {
      ...post,
      tags: tags ? tags.split(',').map(tagName => tagName.trim()).filter(Boolean) : [],
      time_ago: "à l'instant"
    }
  }, 201);
}

function apiGetForumComments(req, res, id) {
  db.prepare('UPDATE forum_posts SET views = views + 1 WHERE id = ?').run(id);
  const comments = db.prepare(`
    SELECT fc.*, u.fullname, u.avatar_initials, u.faculty
    FROM forum_comments fc
    JOIN users u ON u.id = fc.user_id
    WHERE fc.post_id = ?
    ORDER BY fc.is_best_answer DESC, fc.votes DESC, fc.created_at ASC
  `).all(id);
  json(res, { comments: comments.map(comment => ({ ...comment, time_ago: timeAgo(comment.created_at) })) });
}

async function apiCreateForumComment(req, res, id) {
  const body = await readBody(req);
  const userId = parseInt(body.user_id || '0', 10);
  const content = cleanText(body.content);

  if (!userId || !content) return json(res, { error: 'user_id et content requis' }, 400);
  const post = db.prepare('SELECT id, user_id FROM forum_posts WHERE id = ?').get(id);
  if (!post) return json(res, { error: 'Question introuvable' }, 404);

  const result = db.prepare(
    'INSERT INTO forum_comments (post_id, user_id, content) VALUES (?, ?, ?)'
  ).run(id, userId, content);

  if (post.user_id !== userId) {
    const commenter = db.prepare('SELECT fullname FROM users WHERE id = ?').get(userId);
    db.prepare('INSERT INTO notifications (user_id, from_user_id, type, message, ref_id) VALUES (?, ?, ?, ?, ?)')
      .run(
        post.user_id,
        userId,
        'forum_reply',
        `${commenter?.fullname || "Quelqu'un"} a répondu à votre question`,
        id
      );
  }

  const comment = db.prepare(`
    SELECT fc.*, u.fullname, u.avatar_initials, u.faculty
    FROM forum_comments fc JOIN users u ON u.id = fc.user_id WHERE fc.id = ?
  `).get(result.lastInsertRowid);

  json(res, { success: true, comment: { ...comment, time_ago: "à l'instant" } }, 201);
}

// ══════════════════════════════════════════════════════
// MARKETPLACE API
// ══════════════════════════════════════════════════════

function apiGetMarketplace(req, res, url) {
  const q = cleanText(url.searchParams.get('q'));
  const category = cleanText(url.searchParams.get('category'));
  const listingType = normalizeListingType(url.searchParams.get('listing_type') || '');
  const hasListingTypeFilter = cleanText(url.searchParams.get('listing_type')) !== '';
  const excludeUserId = parseInt(url.searchParams.get('exclude_user_id') || '0', 10);
  const sort = cleanText(url.searchParams.get('sort'), 'recent');
  const limit = parseInt(url.searchParams.get('limit') || '20', 10);
  const offset = parseInt(url.searchParams.get('offset') || '0', 10);

  const where = [];
  const params = [];
  if (q) {
    const like = `%${q}%`;
    where.push('(mp.title LIKE ? OR mp.description LIKE ? OR mp.category LIKE ? OR mp.listing_type LIKE ?)');
    params.push(like, like, like, like);
  }
  if (category) {
    where.push('mp.category = ?');
    params.push(category);
  }
  if (hasListingTypeFilter) {
    where.push('mp.listing_type = ?');
    params.push(listingType);
  }
  if (excludeUserId) {
    where.push('mp.user_id != ?');
    params.push(excludeUserId);
  }
  where.push(`(mp.status IS NULL OR mp.status != 'hidden')`);

  const wc = where.length ? `WHERE ${where.join(' AND ')}` : '';
  let orderBy = 'ORDER BY mp.created_at DESC';
  if (sort === 'price_asc') orderBy = 'ORDER BY mp.price ASC, mp.created_at DESC';
  if (sort === 'price_desc') orderBy = 'ORDER BY mp.price DESC, mp.created_at DESC';
  if (sort === 'recent') orderBy = 'ORDER BY mp.created_at DESC';

  const products = db.prepare(`
    SELECT ${MARKETPLACE_SELECT}
    FROM marketplace_products mp
    JOIN users u ON u.id = mp.user_id
    ${wc}
    ${orderBy}
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);

  const total = db.prepare(`SELECT COUNT(*) as c FROM marketplace_products mp ${wc}`).get(...params).c;
  json(res, { products: products.map(formatMarketplaceRow), total });
}

async function apiCreateProduct(req, res) {
  const body = await readBody(req);
  const userId = parseInt(body.user_id || '0', 10);
  const title = cleanText(body.title);
  const price = Number(body.price || 0);
  const category = cleanText(body.category);
  const description = cleanText(body.description) || null;
  const condition = cleanText(body.condition, 'bon') || 'bon';
  const imageUrl = cleanText(body.image_url) || null;
  const listingType = normalizeListingType(body.listing_type);
  const contactPhone = cleanText(body.contact_phone) || null;
  const location = cleanText(body.location) || null;

  if (!userId || !title || !category) {
    return json(res, { error: 'user_id, title et category requis' }, 400);
  }

  const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
  if (!user) return json(res, { error: 'Utilisateur introuvable' }, 404);

  const result = db.prepare(`
    INSERT INTO marketplace_products (
      user_id, title, price, category, description, condition, image_url,
      listing_type, contact_phone, location
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    userId,
    title,
    Number.isFinite(price) ? price : 0,
    category,
    description,
    condition,
    imageUrl,
    listingType,
    contactPhone,
    location
  );

  const product = db.prepare(`
    SELECT ${MARKETPLACE_SELECT}
    FROM marketplace_products mp
    JOIN users u ON u.id = mp.user_id
    WHERE mp.id = ?
  `).get(result.lastInsertRowid);

  json(res, { success: true, product: formatMarketplaceRow(product) }, 201);
}

function apiGetProduct(req, res, id) {
  const product = db.prepare(`
    SELECT ${MARKETPLACE_SELECT}
    FROM marketplace_products mp
    JOIN users u ON u.id = mp.user_id
    WHERE mp.id = ?
  `).get(id);

  if (!product) return json(res, { error: 'Produit introuvable' }, 404);
  json(res, formatMarketplaceRow(product));
}

function apiDeleteProduct(req, res, id) {
  const userId = parseInt(req.headers['x-user-id'] || '0', 10);
  if (!userId) return json(res, { error: 'x-user-id header requis' }, 401);

  const existing = db.prepare('SELECT id, user_id FROM marketplace_products WHERE id = ?').get(id);
  if (!existing) return json(res, { error: 'Annonce introuvable' }, 404);
  if (existing.user_id !== userId) {
    return json(res, { error: 'Suppression non autorisée' }, 403);
  }

  db.prepare('DELETE FROM marketplace_products WHERE id = ? AND user_id = ?').run(id, userId);
  json(res, { success: true, message: 'Annonce supprimée avec succès' });
}


async function apiUpdateProduct(req, res, id) {
  const userId = parseInt(req.headers['x-user-id'] || '0', 10);
  if (!userId) return json(res, { error: 'x-user-id header requis' }, 401);

  const existing = db.prepare('SELECT * FROM marketplace_products WHERE id = ?').get(id);
  if (!existing) return json(res, { error: 'Annonce introuvable' }, 404);
  if (existing.user_id !== userId) return json(res, { error: 'Non autorisé' }, 403);

  const body = await readBody(req);
  const title = cleanText(body.title, existing.title) || existing.title;
  const price = body.price !== undefined ? Number(body.price) : existing.price;
  const description = body.description !== undefined ? cleanText(body.description) : existing.description;
  const condition = cleanText(body.condition, existing.condition) || existing.condition;
  const status = ['active', 'sold', 'hidden'].includes(body.status) ? body.status : existing.status;

  db.prepare(`
    UPDATE marketplace_products
    SET title = ?, price = ?, description = ?, condition = ?, status = ?
    WHERE id = ? AND user_id = ?
  `).run(title, Number.isFinite(price) ? price : 0, description, condition, status, id, userId);

  const product = db.prepare(`
    SELECT ${MARKETPLACE_SELECT}
    FROM marketplace_products mp
    JOIN users u ON u.id = mp.user_id
    WHERE mp.id = ?
  `).get(id);
  json(res, { success: true, product: formatMarketplaceRow(product) });
}

async function apiUpdateProductStatus(req, res, id) {
  const userId = parseInt(req.headers['x-user-id'] || '0', 10);
  if (!userId) return json(res, { error: 'Non authentifié' }, 401);

  const existing = db.prepare('SELECT id, user_id FROM marketplace_products WHERE id = ?').get(id);
  if (!existing) return json(res, { error: 'Annonce introuvable' }, 404);
  if (existing.user_id !== userId) return json(res, { error: 'Non autorisé' }, 403);

  const body = await readBody(req);
  const newStatus = body.status;
  if (!['active', 'sold', 'hidden'].includes(newStatus)) {
    return json(res, { error: 'Statut invalide' }, 400);
  }

  db.prepare('UPDATE marketplace_products SET status = ? WHERE id = ?').run(newStatus, id);
  json(res, { success: true, status: newStatus });
}

// ══════════════════════════════════════════════════════
// MESSAGES API
// ══════════════════════════════════════════════════════

function apiGetMessages(req, res, url) {
  const myId = parseInt(req.headers['x-user-id'] || url.searchParams.get('me') || '0', 10);
  const withId = parseInt(url.searchParams.get('with') || '0', 10);
  const limit = parseInt(url.searchParams.get('limit') || '50', 10);

  if (!myId || !withId) return json(res, { error: 'Paramètres me et with requis' }, 400);

  db.prepare(`
    UPDATE messages SET is_read = 1
    WHERE sender_id = ? AND receiver_id = ? AND is_read = 0
  `).run(withId, myId);

  const messages = db.prepare(`
    SELECT m.id, m.message_text, m.is_read, m.created_at,
      m.sender_id, m.receiver_id,
      su.fullname AS sender_name, su.avatar AS sender_avatar,
      ru.fullname AS receiver_name
    FROM messages m
    JOIN users su ON su.id = m.sender_id
    JOIN users ru ON ru.id = m.receiver_id
    WHERE (m.sender_id = ? AND m.receiver_id = ?)
       OR (m.sender_id = ? AND m.receiver_id = ?)
    ORDER BY m.created_at ASC
    LIMIT ?
  `).all(myId, withId, withId, myId, limit);

  const otherUser = db.prepare(`
    SELECT id, fullname, avatar, avatar_initials, faculty, specialty
    FROM users WHERE id = ?
  `).get(withId);

  json(res, {
    messages: messages.map(message => ({ ...message, time_ago: timeAgo(message.created_at) })),
    other_user: otherUser
  });
}

async function apiSendMessage(req, res) {
  const body = await readBody(req);
  const senderId = parseInt(body.sender_id || '0', 10);
  const receiverId = parseInt(body.receiver_id || '0', 10);
  const messageText = cleanText(body.message_text);

  if (!senderId || !receiverId || !messageText) {
    return json(res, { error: 'sender_id, receiver_id, message_text requis' }, 400);
  }
  if (senderId === receiverId) return json(res, { error: 'Impossible d\'envoyer un message à soi-même' }, 400);

  const sender = db.prepare('SELECT id FROM users WHERE id = ?').get(senderId);
  const receiver = db.prepare('SELECT id FROM users WHERE id = ?').get(receiverId);
  if (!sender || !receiver) return json(res, { error: 'Utilisateur introuvable' }, 404);

  const result = db.prepare(`
    INSERT INTO messages (sender_id, receiver_id, message_text)
    VALUES (?, ?, ?)
  `).run(senderId, receiverId, messageText);

  const message = db.prepare(`
    SELECT m.*, u.fullname AS sender_name, u.avatar AS sender_avatar
    FROM messages m
    JOIN users u ON u.id = m.sender_id
    WHERE m.id = ?
  `).get(result.lastInsertRowid);

  json(res, { success: true, message: { ...message, time_ago: 'à l\'instant' } }, 201);
}

function apiGetConversations(req, res) {
  const myId = parseInt(req.headers['x-user-id'] || '0', 10);
  if (!myId) return json(res, { error: 'x-user-id header requis' }, 401);

  const conversations = db.prepare(`
    SELECT
      CASE WHEN m.sender_id = ? THEN m.receiver_id ELSE m.sender_id END AS other_id,
      MAX(m.created_at) AS last_at,
      COUNT(CASE WHEN m.is_read = 0 AND m.receiver_id = ? THEN 1 END) AS unread_count
    FROM messages m
    WHERE m.sender_id = ? OR m.receiver_id = ?
    GROUP BY other_id
    ORDER BY last_at DESC
  `).all(myId, myId, myId, myId);

  const withUser = conversations.map(conversation => {
    const user = db.prepare(`
      SELECT id, fullname, avatar, avatar_initials, faculty, specialty
      FROM users WHERE id = ?
    `).get(conversation.other_id);
    const lastMsg = db.prepare(`
      SELECT message_text FROM messages
      WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
      ORDER BY created_at DESC LIMIT 1
    `).get(myId, conversation.other_id, conversation.other_id, myId);

    return {
      ...conversation,
      user,
      last_message: lastMsg?.message_text || '',
      time_ago: timeAgo(conversation.last_at)
    };
  });

  json(res, { conversations: withUser });
}

// ══════════════════════════════════════════════════════
// USERS API
// ══════════════════════════════════════════════════════

function apiGetUsers(req, res, url) {
  const q = cleanText(url.searchParams.get('q'));
  const limit = parseInt(url.searchParams.get('limit') || '20', 10);

  let users;
  if (q) {
    const like = `%${q}%`;
    users = db.prepare(`
      SELECT id, fullname, email, faculty, specialty, avatar, avatar_initials, phone, created_at
      FROM users
      WHERE fullname LIKE ? OR faculty LIKE ? OR specialty LIKE ?
      ORDER BY fullname
      LIMIT ?
    `).all(like, like, like, limit);
  } else {
    users = db.prepare(`
      SELECT id, fullname, email, faculty, specialty, avatar, avatar_initials, phone, created_at
      FROM users
      ORDER BY created_at DESC
      LIMIT ?
    `).all(limit);
  }

  json(res, { users, total: users.length });
}

function apiGetUser(req, res, id) {
  const user = db.prepare(`SELECT ${USER_PUBLIC_SELECT} FROM users WHERE id = ?`).get(id);
  if (!user) return json(res, { error: 'Utilisateur introuvable' }, 404);

  const skills = db.prepare(`
    SELECT s.skill_name FROM skills s
    JOIN user_skills us ON us.skill_id = s.id
    WHERE us.user_id = ?
  `).all(id).map(item => item.skill_name);

  const postCount = db.prepare('SELECT COUNT(*) as c FROM posts WHERE user_id = ?').get(id).c;
  const productCount = db.prepare('SELECT COUNT(*) as c FROM marketplace_products WHERE user_id = ?').get(id).c;
  const connectionCount = countAcceptedConnections(id);

  json(res, {
    ...user,
    avatar_initials: user.avatar_initials || computeInitials(user.fullname),
    skills,
    post_count: postCount,
    product_count: productCount,
    connection_count: connectionCount
  });
}

async function apiUpdateUser(req, res, id) {
  const existing = db.prepare(`SELECT ${USER_PUBLIC_SELECT} FROM users WHERE id = ?`).get(id);
  if (!existing) return json(res, { error: 'Utilisateur introuvable' }, 404);

  const body = await readBody(req);
  const fullname = cleanText(body.fullname, existing.fullname) || existing.fullname;
  const bio = cleanText(body.bio, existing.bio || '') || null;
  const faculty = cleanText(body.faculty, existing.faculty || '');
  const specialty = cleanText(body.specialty, existing.specialty || '');
  const phone = cleanText(body.phone, existing.phone || '') || null;
  const avatarInitials = cleanText(body.avatar_initials, computeInitials(fullname)) || computeInitials(fullname);

  db.prepare(`
    UPDATE users
    SET fullname = ?, bio = ?, faculty = ?, specialty = ?, phone = ?, avatar_initials = ?
    WHERE id = ?
  `).run(fullname, bio, faculty, specialty, phone, avatarInitials, id);

  const updatedUser = db.prepare(`SELECT ${USER_PUBLIC_SELECT} FROM users WHERE id = ?`).get(id);
  const postCount = db.prepare('SELECT COUNT(*) as c FROM posts WHERE user_id = ?').get(id).c;
  const productCount = db.prepare('SELECT COUNT(*) as c FROM marketplace_products WHERE user_id = ?').get(id).c;
  const connectionCount = countAcceptedConnections(id);

  json(res, {
    success: true,
    user: {
      ...updatedUser,
      avatar_initials: updatedUser.avatar_initials || computeInitials(updatedUser.fullname),
      post_count: postCount,
      product_count: productCount,
      connection_count: connectionCount
    }
  });
}

function apiGetUserProducts(req, res, id) {
  const user = db.prepare('SELECT id FROM users WHERE id = ?').get(id);
  if (!user) return json(res, { error: 'Utilisateur introuvable' }, 404);

  const products = db.prepare(`
    SELECT mp.id, mp.user_id, mp.title, mp.price, mp.category, mp.image_url,
      mp.description, mp.condition, mp.listing_type, mp.contact_phone, mp.location, mp.status, mp.created_at
    FROM marketplace_products mp
    WHERE mp.user_id = ?
    ORDER BY mp.created_at DESC
  `).all(id);

  json(res, { products: products.map(formatMarketplaceRow) });
}


function normalizeAccountStatus(value, fallback = 'active') {
  return ['active', 'pending', 'banned'].includes(value) ? value : fallback;
}

function sanitizeAdminUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    fullname: user.fullname,
    email: user.email,
    faculty: user.faculty,
    specialty: user.specialty,
    bio: user.bio || null,
    phone: user.phone || null,
    avatar_initials: user.avatar_initials || computeInitials(user.fullname),
    role: user.role || 'student',
    account_status: user.account_status || 'active',
    created_at: user.created_at,
    last_seen_at: user.last_seen_at
  };
}

function apiAdminSession(req, res) {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  json(res, { user: sanitizeAdminUser(admin) });
}

function apiAdminDashboard(req, res) {
  const admin = requireAdmin(req, res);
  if (!admin) return;

  const stats = {
    users: db.prepare('SELECT COUNT(*) as c FROM users').get().c,
    admins: db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'admin'`).get().c,
    banned_users: db.prepare(`SELECT COUNT(*) as c FROM users WHERE account_status = 'banned'`).get().c,
    active_ads: db.prepare(`SELECT COUNT(*) as c FROM marketplace_products WHERE status = 'active'`).get().c,
    hidden_ads: db.prepare(`SELECT COUNT(*) as c FROM marketplace_products WHERE status = 'hidden'`).get().c,
    sold_ads: db.prepare(`SELECT COUNT(*) as c FROM marketplace_products WHERE status = 'sold'`).get().c,
    posts: db.prepare('SELECT COUNT(*) as c FROM posts').get().c,
    forum_posts: db.prepare('SELECT COUNT(*) as c FROM forum_posts').get().c,
    messages: db.prepare('SELECT COUNT(*) as c FROM messages').get().c,
    formations: db.prepare('SELECT COUNT(*) as c FROM filieres').get().c,
    modules: db.prepare('SELECT COUNT(*) as c FROM modules').get().c
  };

  const recentUsers = db.prepare(`
    SELECT ${USER_PUBLIC_SELECT}
    FROM users
    ORDER BY datetime(created_at) DESC
    LIMIT 6
  `).all().map(sanitizeAdminUser);

  const recentAds = db.prepare(`
    SELECT mp.id, mp.title, mp.price, mp.status, mp.created_at, u.fullname AS seller_name
    FROM marketplace_products mp
    JOIN users u ON u.id = mp.user_id
    ORDER BY datetime(mp.created_at) DESC
    LIMIT 6
  `).all();

  const recentContent = db.prepare(`
    SELECT 'post' AS content_type, p.id, p.content AS content_title, p.created_at, u.fullname AS author_name
    FROM posts p
    JOIN users u ON u.id = p.user_id
    UNION ALL
    SELECT 'forum' AS content_type, fp.id, fp.title AS content_title, fp.created_at, u.fullname AS author_name
    FROM forum_posts fp
    JOIN users u ON u.id = fp.user_id
    ORDER BY datetime(created_at) DESC
    LIMIT 8
  `).all();

  json(res, { stats, recent_users: recentUsers, recent_ads: recentAds, recent_content: recentContent });
}

function apiAdminGetUsers(req, res, url) {
  const admin = requireAdmin(req, res);
  if (!admin) return;

  const q = cleanText(url.searchParams.get('q'));
  const status = cleanText(url.searchParams.get('status'));
  const role = cleanText(url.searchParams.get('role'));
  const limit = parseInt(url.searchParams.get('limit') || '50', 10);
  const offset = parseInt(url.searchParams.get('offset') || '0', 10);

  const where = [];
  const params = [];
  if (q) {
    const like = `%${q}%`;
    where.push('(u.fullname LIKE ? OR u.email LIKE ? OR u.faculty LIKE ? OR u.specialty LIKE ?)');
    params.push(like, like, like, like);
  }
  if (status) {
    where.push('u.account_status = ?');
    params.push(status);
  }
  if (role) {
    where.push('u.role = ?');
    params.push(role);
  }
  const wc = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const users = db.prepare(`
    SELECT ${USER_PUBLIC_SELECT},
      (SELECT COUNT(*) FROM posts p WHERE p.user_id = users.id) AS post_count,
      (SELECT COUNT(*) FROM marketplace_products mp WHERE mp.user_id = users.id) AS ad_count,
      (SELECT COUNT(*) FROM messages m WHERE m.sender_id = users.id OR m.receiver_id = users.id) AS message_count
    FROM users
    ${wc.replaceAll('u.', 'users.')}
    ORDER BY datetime(created_at) DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset).map((user) => ({
    ...sanitizeAdminUser(user),
    post_count: user.post_count,
    ad_count: user.ad_count,
    message_count: user.message_count
  }));

  const total = db.prepare(`SELECT COUNT(*) as c FROM users u ${wc}`).get(...params).c;
  json(res, { users, total });
}

async function apiAdminUpdateUser(req, res, id) {
  const admin = requireAdmin(req, res);
  if (!admin) return;

  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!target) return json(res, { error: 'Utilisateur introuvable' }, 404);

  const body = await readBody(req);
  const action = cleanText(body.action);

  if (admin.id === id && ['ban', 'delete', 'make_student'].includes(action)) {
    return json(res, { error: 'Impossible de modifier votre propre compte admin de cette manière' }, 400);
  }

  if (action === 'ban') {
    db.prepare(`UPDATE users SET account_status = 'banned' WHERE id = ?`).run(id);
  } else if (action === 'activate') {
    db.prepare(`UPDATE users SET account_status = 'active' WHERE id = ?`).run(id);
  } else if (action === 'make_admin') {
    db.prepare(`UPDATE users SET role = 'admin', account_status = 'active' WHERE id = ?`).run(id);
  } else if (action === 'make_student') {
    db.prepare(`UPDATE users SET role = 'student' WHERE id = ?`).run(id);
  } else if (action === 'delete') {
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    return json(res, { success: true, message: 'Utilisateur supprimé' });
  } else {
    const fullname = cleanText(body.fullname, target.fullname) || target.fullname;
    const faculty = cleanText(body.faculty, target.faculty || '');
    const specialty = cleanText(body.specialty, target.specialty || '');
    const role = ['student', 'admin', 'moderator'].includes(body.role) ? body.role : (target.role || 'student');
    const accountStatus = normalizeAccountStatus(body.account_status, target.account_status || 'active');
    db.prepare(`
      UPDATE users
      SET fullname = ?, faculty = ?, specialty = ?, role = ?, account_status = ?, avatar_initials = ?
      WHERE id = ?
    `).run(fullname, faculty, specialty, role, accountStatus, computeInitials(fullname), id);
  }

  const updated = db.prepare(`SELECT ${USER_PUBLIC_SELECT} FROM users WHERE id = ?`).get(id);
  json(res, { success: true, user: sanitizeAdminUser(updated) });
}

function apiAdminGetAds(req, res, url) {
  const admin = requireAdmin(req, res);
  if (!admin) return;

  const q = cleanText(url.searchParams.get('q'));
  const status = cleanText(url.searchParams.get('status'));
  const limit = parseInt(url.searchParams.get('limit') || '50', 10);
  const offset = parseInt(url.searchParams.get('offset') || '0', 10);

  const where = [];
  const params = [];
  if (q) {
    const like = `%${q}%`;
    where.push('(mp.title LIKE ? OR mp.description LIKE ? OR u.fullname LIKE ? OR mp.category LIKE ?)');
    params.push(like, like, like, like);
  }
  if (status) {
    where.push('mp.status = ?');
    params.push(status);
  }
  const wc = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const ads = db.prepare(`
    SELECT ${MARKETPLACE_SELECT}
    FROM marketplace_products mp
    JOIN users u ON u.id = mp.user_id
    ${wc}
    ORDER BY datetime(mp.created_at) DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset).map(formatMarketplaceRow);

  const total = db.prepare(`
    SELECT COUNT(*) as c
    FROM marketplace_products mp
    JOIN users u ON u.id = mp.user_id
    ${wc}
  `).get(...params).c;

  json(res, { ads, total });
}

async function apiAdminUpdateAdStatus(req, res, id) {
  const admin = requireAdmin(req, res);
  if (!admin) return;

  const existing = db.prepare('SELECT id FROM marketplace_products WHERE id = ?').get(id);
  if (!existing) return json(res, { error: 'Annonce introuvable' }, 404);

  const body = await readBody(req);
  const status = body.status;
  if (!['active', 'sold', 'hidden'].includes(status)) {
    return json(res, { error: 'Statut invalide' }, 400);
  }

  db.prepare('UPDATE marketplace_products SET status = ? WHERE id = ?').run(status, id);
  const ad = db.prepare(`
    SELECT ${MARKETPLACE_SELECT}
    FROM marketplace_products mp
    JOIN users u ON u.id = mp.user_id
    WHERE mp.id = ?
  `).get(id);
  json(res, { success: true, ad: formatMarketplaceRow(ad) });
}

function apiAdminDeleteAd(req, res, id) {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const existing = db.prepare('SELECT id FROM marketplace_products WHERE id = ?').get(id);
  if (!existing) return json(res, { error: 'Annonce introuvable' }, 404);
  db.prepare('DELETE FROM marketplace_products WHERE id = ?').run(id);
  json(res, { success: true, message: 'Annonce supprimée' });
}

function apiAdminContent(req, res) {
  const admin = requireAdmin(req, res);
  if (!admin) return;

  const posts = db.prepare(`
    SELECT 'post' AS content_type, p.id, p.content AS title, p.created_at, u.fullname AS author_name
    FROM posts p
    JOIN users u ON u.id = p.user_id
    ORDER BY datetime(p.created_at) DESC
    LIMIT 15
  `).all();

  const forumPosts = db.prepare(`
    SELECT 'forum' AS content_type, fp.id, fp.title, fp.created_at, u.fullname AS author_name
    FROM forum_posts fp
    JOIN users u ON u.id = fp.user_id
    ORDER BY datetime(fp.created_at) DESC
    LIMIT 15
  `).all();

  json(res, { items: [...posts, ...forumPosts].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 20) });
}

function apiAdminDeletePost(req, res, id) {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  db.prepare('DELETE FROM posts WHERE id = ?').run(id);
  json(res, { success: true, message: 'Publication supprimée' });
}

function apiAdminDeleteForum(req, res, id) {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  db.prepare('DELETE FROM forum_posts WHERE id = ?').run(id);
  json(res, { success: true, message: 'Sujet forum supprimé' });
}

function apiAdminMeta(req, res) {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const departements = db.prepare('SELECT id, nom FROM departements ORDER BY nom').all();
  const domaines = db.prepare('SELECT id, nom FROM domaines ORDER BY nom').all();
  json(res, { departements, domaines });
}

function apiAdminFormations(req, res, url) {
  const admin = requireAdmin(req, res);
  if (!admin) return;

  const q = cleanText(url.searchParams.get('q'));
  const limit = parseInt(url.searchParams.get('limit') || '100', 10);
  const where = [];
  const params = [];
  if (q) {
    const like = `%${q}%`;
    where.push('(f.nom LIKE ? OR d.nom LIKE ? OR dept.nom LIKE ?)');
    params.push(like, like, like);
  }
  const wc = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const formations = db.prepare(`
    SELECT f.id, f.nom, f.description, f.debouches, f.departement_id, f.domaine_id,
      d.nom AS domaine, dept.nom AS departement,
      (SELECT COUNT(*) FROM modules m WHERE m.filiere_id = f.id) AS modules_count,
      (SELECT COUNT(*) FROM specialites s WHERE s.filiere_id = f.id) AS specialites_count
    FROM filieres f
    JOIN domaines d ON d.id = f.domaine_id
    JOIN departements dept ON dept.id = f.departement_id
    ${wc}
    ORDER BY d.nom, f.nom
    LIMIT ?
  `).all(...params, limit);
  json(res, {
    formations: formations.map((f) => ({
      ...f,
      debouches: JSON.parse(f.debouches || '[]')
    }))
  });
}

async function apiAdminCreateFormation(req, res) {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const body = await readBody(req);
  const nom = cleanText(body.nom);
  const description = cleanText(body.description) || null;
  const domaineId = parseInt(body.domaine_id || '0', 10);
  const departementId = parseInt(body.departement_id || '0', 10);
  const debouches = Array.isArray(body.debouches) ? body.debouches.map((item) => cleanText(item)).filter(Boolean) : [];
  if (!nom || !domaineId || !departementId) {
    return json(res, { error: 'nom, domaine_id et departement_id requis' }, 400);
  }
  const result = db.prepare(`
    INSERT INTO filieres (departement_id, domaine_id, nom, description, debouches)
    VALUES (?, ?, ?, ?, ?)
  `).run(departementId, domaineId, nom, description, JSON.stringify(debouches));
  json(res, { success: true, id: result.lastInsertRowid });
}

async function apiAdminUpdateFormation(req, res, id) {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const existing = db.prepare('SELECT * FROM filieres WHERE id = ?').get(id);
  if (!existing) return json(res, { error: 'Filière introuvable' }, 404);
  const body = await readBody(req);
  const nom = cleanText(body.nom, existing.nom) || existing.nom;
  const description = cleanText(body.description, existing.description || '') || null;
  const domaineId = parseInt(body.domaine_id || existing.domaine_id || '0', 10);
  const departementId = parseInt(body.departement_id || existing.departement_id || '0', 10);
  const debouches = Array.isArray(body.debouches)
    ? body.debouches.map((item) => cleanText(item)).filter(Boolean)
    : JSON.parse(existing.debouches || '[]');
  db.prepare(`
    UPDATE filieres
    SET nom = ?, description = ?, domaine_id = ?, departement_id = ?, debouches = ?
    WHERE id = ?
  `).run(nom, description, domaineId, departementId, JSON.stringify(debouches), id);
  json(res, { success: true });
}

function apiAdminDeleteFormation(req, res, id) {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const existing = db.prepare('SELECT id FROM filieres WHERE id = ?').get(id);
  if (!existing) return json(res, { error: 'Filière introuvable' }, 404);
  db.prepare('DELETE FROM filieres WHERE id = ?').run(id);
  json(res, { success: true, message: 'Filière supprimée' });
}

// ══════════════════════════════════════════════════════
// HTTP SERVER
// ══════════════════════════════════════════════════════
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = url.pathname;
  const method = req.method.toUpperCase();

  // CORS preflight
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, x-user-id, x-auth-token',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS'
    });
    return res.end();
  }

  if (pathname.startsWith('/api/')) {
    try {
      // ── Orientation ──
      if (pathname === '/api/health' && method === 'GET') return apiHealth(req, res);
      if (pathname === '/api/stats' && method === 'GET') return apiStats(req, res);
      if (pathname === '/api/domaines' && method === 'GET') return apiDomaines(req, res);
      if (pathname === '/api/formations' && method === 'GET') return apiFormations(req, res, url);
      if (pathname === '/api/search' && method === 'GET') return apiSearch(req, res, url);

      let match = pathname.match(/^\/api\/formations\/(\d+)$/);
      if (match && method === 'GET') return apiFormationDetail(req, res, parseInt(match[1], 10));

      // ── Auth ──
      if (pathname === '/api/auth/register' && method === 'POST') return await apiRegister(req, res);
      if (pathname === '/api/auth/login' && method === 'POST') return await apiLogin(req, res);
      if (pathname === '/api/auth/me' && method === 'GET') return apiMe(req, res);

      // ── Posts ──
      if (pathname === '/api/posts' && method === 'GET') return apiGetPosts(req, res, url);
      if (pathname === '/api/posts' && method === 'POST') return await apiCreatePost(req, res);
      match = pathname.match(/^\/api\/posts\/(\d+)\/like$/);
      if (match && method === 'POST') return await apiLikePost(req, res, parseInt(match[1], 10));
      if (match && method === 'DELETE') return await apiUnlikePost(req, res, parseInt(match[1], 10));

      // ── Friendships / Notifications ──
      if (pathname === '/api/friendships' && method === 'POST') return await apiSendFriendRequest(req, res);
      if (pathname === '/api/notifications' && method === 'GET') return apiGetNotifications(req, res);
      if (pathname === '/api/notifications/read-all' && method === 'PUT') return apiMarkNotificationsRead(req, res);
      if (pathname === '/api/unread-summary' && method === 'GET') return apiUnreadSummary(req, res);

      // ── Forum ──
      if (pathname === '/api/forum' && method === 'GET') return apiGetForumPosts(req, res, url);
      if (pathname === '/api/forum' && method === 'POST') return await apiCreateForumPost(req, res);
      match = pathname.match(/^\/api\/forum\/(\d+)\/comments$/);
      if (match && method === 'GET') return apiGetForumComments(req, res, parseInt(match[1], 10));
      if (match && method === 'POST') return await apiCreateForumComment(req, res, parseInt(match[1], 10));

      // ── Friendship response (Fix Bug 1) ──
      match = pathname.match(/^\/api\/friendships\/(\d+)\/respond$/);
      if (match && method === 'POST') return await apiRespondFriendship(req, res, parseInt(match[1], 10));

      // ── Marketplace ──
      if (pathname === '/api/marketplace' && method === 'GET') return apiGetMarketplace(req, res, url);
      if (pathname === '/api/marketplace' && method === 'POST') return await apiCreateProduct(req, res);
      match = pathname.match(/^\/api\/marketplace\/(\d+)\/status$/);
      if (match && method === 'PUT') return await apiUpdateProductStatus(req, res, parseInt(match[1], 10));
      match = pathname.match(/^\/api\/marketplace\/(\d+)$/);
      if (match && method === 'GET') return apiGetProduct(req, res, parseInt(match[1], 10));
      if (match && method === 'PUT') return await apiUpdateProduct(req, res, parseInt(match[1], 10));
      if (match && method === 'DELETE') return apiDeleteProduct(req, res, parseInt(match[1], 10));

      // ── Messages ──
      if (pathname === '/api/messages' && method === 'GET') return apiGetMessages(req, res, url);
      if (pathname === '/api/messages' && method === 'POST') return await apiSendMessage(req, res);
      if (pathname === '/api/conversations' && method === 'GET') return apiGetConversations(req, res);

      // ── Users ──
      if (pathname === '/api/users' && method === 'GET') return apiGetUsers(req, res, url);
      match = pathname.match(/^\/api\/users\/(\d+)\/products$/);
      if (match && method === 'GET') return apiGetUserProducts(req, res, parseInt(match[1], 10));
      match = pathname.match(/^\/api\/users\/(\d+)$/);
      if (match && method === 'GET') return apiGetUser(req, res, parseInt(match[1], 10));
      if (match && method === 'PUT') return await apiUpdateUser(req, res, parseInt(match[1], 10));

      // ── Admin ──
      if (pathname === '/api/admin/session' && method === 'GET') return apiAdminSession(req, res);
      if (pathname === '/api/admin/dashboard' && method === 'GET') return apiAdminDashboard(req, res);
      if (pathname === '/api/admin/users' && method === 'GET') return apiAdminGetUsers(req, res, url);
      match = pathname.match(/^\/api\/admin\/users\/(\d+)$/);
      if (match && method === 'PUT') return await apiAdminUpdateUser(req, res, parseInt(match[1], 10));
      if (pathname === '/api/admin/ads' && method === 'GET') return apiAdminGetAds(req, res, url);
      match = pathname.match(/^\/api\/admin\/ads\/(\d+)\/status$/);
      if (match && method === 'PUT') return await apiAdminUpdateAdStatus(req, res, parseInt(match[1], 10));
      match = pathname.match(/^\/api\/admin\/ads\/(\d+)$/);
      if (match && method === 'DELETE') return apiAdminDeleteAd(req, res, parseInt(match[1], 10));
      if (pathname === '/api/admin/content' && method === 'GET') return apiAdminContent(req, res);
      match = pathname.match(/^\/api\/admin\/posts\/(\d+)$/);
      if (match && method === 'DELETE') return apiAdminDeletePost(req, res, parseInt(match[1], 10));
      match = pathname.match(/^\/api\/admin\/forum\/(\d+)$/);
      if (match && method === 'DELETE') return apiAdminDeleteForum(req, res, parseInt(match[1], 10));
      if (pathname === '/api/admin/meta' && method === 'GET') return apiAdminMeta(req, res);
      if (pathname === '/api/admin/formations' && method === 'GET') return apiAdminFormations(req, res, url);
      if (pathname === '/api/admin/formations' && method === 'POST') return await apiAdminCreateFormation(req, res);
      match = pathname.match(/^\/api\/admin\/formations\/(\d+)$/);
      if (match && method === 'PUT') return await apiAdminUpdateFormation(req, res, parseInt(match[1], 10));
      if (match && method === 'DELETE') return apiAdminDeleteFormation(req, res, parseInt(match[1], 10));

      return json(res, { error: 'Route API inconnue' }, 404);
    } catch (error) {
      console.error('❌ API error:', error);
      return json(res, { error: 'Erreur serveur interne' }, 500);
    }
  }

  // ══ Static Assets ══
  if (pathname.startsWith('/static/')) {
    const filePath = path.join(PUBLIC_DIR, pathname);
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      return fs.createReadStream(filePath).pipe(res);
    }
    res.writeHead(404);
    return res.end('Not found');
  }

  // ══ Page Routes ══
  const htmlFile = ROUTES[pathname];
  if (htmlFile) {
    const filePath = path.join(PUBLIC_DIR, htmlFile);
    if (fs.existsSync(filePath)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(filePath).pipe(res);
    }
  }

  if (pathname.endsWith('.html')) {
    const filePath = path.join(PUBLIC_DIR, pathname.slice(1));
    if (fs.existsSync(filePath)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(filePath).pipe(res);
    }
  }

  res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>body{font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#F8FAFC;}</style>
</head><body><div style="text-align:center;">
<h1 style="font-size:4rem;color:#1E3A8A;">404</h1>
<p style="color:#64748B;">Page introuvable — <a href="/" style="color:#1E3A8A;">Accueil</a></p>
</div></body></html>`);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ Campus Connect Annaba v2.1 — http://0.0.0.0:${PORT}`);
  console.log('📄 Pages: /, /login, /register, /dashboard, /profile, /messages, /orientation, /marketplace, /sell');
  console.log('🔌 API Orientation: /api/health · /api/formations · /api/search');
  console.log('🔌 API Social:      /api/auth/* · /api/posts · /api/marketplace · /api/messages · /api/users');
});
