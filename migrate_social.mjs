/**
 * migrate_social.mjs
 * Ajoute les tables sociales dans webapp.db :
 * users, posts, post_likes, messages, marketplace_products, skills, user_skills
 * Compatible SQLite (converti depuis le schema MySQL cam__con_nnaba.sql)
 */
import Database from 'better-sqlite3';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const db = new Database(path.join(__dirname, 'webapp.db'));
db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');

console.log('🔄 Migration des tables sociales...');

db.exec(`

-- ── USERS ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  fullname       TEXT NOT NULL,
  email          TEXT NOT NULL UNIQUE,
  password       TEXT NOT NULL,
  avatar         TEXT DEFAULT 'default-avatar.png',
  faculty        TEXT NOT NULL DEFAULT '',
  specialty      TEXT NOT NULL DEFAULT '',
  bio            TEXT DEFAULT NULL,
  role           TEXT NOT NULL DEFAULT 'student',
  account_status TEXT NOT NULL DEFAULT 'active',
  last_seen_at   TEXT DEFAULT NULL,
  created_at     DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ── SKILLS ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS skills (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  skill_name TEXT NOT NULL UNIQUE
);

-- ── USER_SKILLS ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_skills (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  skill_id INTEGER NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, skill_id)
);

-- ── POSTS ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS posts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content    TEXT NOT NULL,
  tags       TEXT DEFAULT NULL,
  image_url  TEXT DEFAULT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ── POST_LIKES ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS post_likes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(post_id, user_id)
);

CREATE TABLE IF NOT EXISTS friendships (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected')),
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(requester_id, addressee_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  type         TEXT NOT NULL DEFAULT 'friend_request',
  message      TEXT NOT NULL,
  is_read      INTEGER NOT NULL DEFAULT 0,
  ref_id       INTEGER,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ── MESSAGES ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS messages (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_text TEXT NOT NULL,
  is_read      INTEGER DEFAULT 0,
  created_at   DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ── MARKETPLACE_PRODUCTS ──────────────────────────────
CREATE TABLE IF NOT EXISTS marketplace_products (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  price       REAL NOT NULL DEFAULT 0.00,
  category    TEXT NOT NULL,
  image_url   TEXT DEFAULT NULL,
  description TEXT DEFAULT NULL,
  condition   TEXT DEFAULT 'bon',
  created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ── Indexes ───────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_posts_user_id ON posts(user_id);
CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_post_likes_post ON post_likes(post_id);
CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id);
CREATE INDEX IF NOT EXISTS idx_messages_receiver ON messages(receiver_id);
CREATE INDEX IF NOT EXISTS idx_marketplace_user ON marketplace_products(user_id);
CREATE INDEX IF NOT EXISTS idx_marketplace_created ON marketplace_products(created_at DESC);

`);

console.log('✅ Tables créées.');

const ADMIN_EMAIL = 'dihaannaba@univ-annaba.dz';
const ADMIN_PASSWORD = 'diha123.';

function hashPassword(password) {
  return crypto.createHash('sha256').update(password + 'campus_connect_annaba_2024').digest('hex');
}

function addColumnIfMissing(tableName, columnName, columnDef) {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all();
  const exists = columns.some((col) => col.name === columnName);
  if (!exists) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDef}`);
    console.log(`➕ Colonne ajoutée: ${tableName}.${columnName}`);
  }
}

// ── Colonnes additionnelles safe to re-run ─────────────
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

// ── Données de test ────────────────────────────────────
const usersExist = db.prepare('SELECT COUNT(*) as c FROM users').get().c;

if (usersExist === 0) {
  console.log('🌱 Insertion de données de test...');

  // bcrypt-like simple hash simulation (pour dev — en prod utiliser bcryptjs)
  // Mot de passe = "password123" → stocké tel quel avec prefixe pour test
  const DEMO_HASH = '$demo$password123';

  const insertUser = db.prepare(`
    INSERT INTO users (fullname, email, password, faculty, specialty, bio, phone, avatar_initials)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const u1 = insertUser.run('Salah Eddine Khouni', 'khouni@univ-annaba.dz', DEMO_HASH, 'NTIC', 'Informatique L3', 'Étudiant passionné par l\'IA et le développement web 🚀', '+213550000001', 'SEK');
  const u2 = insertUser.run('Dhia Eddine Kolli',   'kolli@univ-annaba.dz',  DEMO_HASH, 'NTIC', 'Informatique L2', 'Fan de cybersécurité et réseaux 💻', '+213550000002', 'DEK');
  const u3 = insertUser.run('Amira Benali',         'benali@univ-annaba.dz', DEMO_HASH, 'Médecine', 'Médecine 4ème année', 'Future médecin, passionnée de recherche médicale 🏥', '+213550000003', 'AB');
  const u4 = insertUser.run('Yacine Bouzid',        'bouzid@univ-annaba.dz', DEMO_HASH, 'Droit', 'Droit L3', 'Juriste en herbe, intéressé par le droit des nouvelles technologies ⚖️', '+213550000004', 'YB');

  // Posts de test
  const insertPost = db.prepare('INSERT INTO posts (user_id, content, tags) VALUES (?, ?, ?)');
  const p1 = insertPost.run(u1.lastInsertRowid, 'Quelqu\'un a les polycopiés de Mme Bourenane pour le module Algorithmique S3 ? Je cherche désespérément avant l\'examen 😅', 'Informatique,Algorithmique,S3');
  const p2 = insertPost.run(u2.lastInsertRowid, 'Groupe de révision pour l\'exam de Réseaux ce vendredi à 14h à la bibliothèque centrale ! On se retrouve en salle de lecture 📚', 'Réseaux,Révision,L2');
  const p3 = insertPost.run(u3.lastInsertRowid, 'Super séance de TP Anatomie aujourd\'hui ! Merci Dr. Messaoudi pour sa pédagogie exceptionnelle 👨‍⚕️', 'Médecine,Anatomie,TP');
  const p4 = insertPost.run(u1.lastInsertRowid, 'Je mets en vente mon livre "Structures de données et algorithmes" de Cormen - excellent état, acheté cette année. Prix : 800 DA 📗', 'Vente,Livre,Algorithmique');

  // Likes de test
  db.prepare('INSERT OR IGNORE INTO post_likes (post_id, user_id) VALUES (?, ?)').run(p1.lastInsertRowid, u2.lastInsertRowid);
  db.prepare('INSERT OR IGNORE INTO post_likes (post_id, user_id) VALUES (?, ?)').run(p1.lastInsertRowid, u3.lastInsertRowid);
  db.prepare('INSERT OR IGNORE INTO post_likes (post_id, user_id) VALUES (?, ?)').run(p2.lastInsertRowid, u1.lastInsertRowid);
  db.prepare('INSERT OR IGNORE INTO post_likes (post_id, user_id) VALUES (?, ?)').run(p4.lastInsertRowid, u3.lastInsertRowid);

  // Messages de test
  const insertMsg = db.prepare('INSERT INTO messages (sender_id, receiver_id, message_text) VALUES (?, ?, ?)');
  insertMsg.run(u2.lastInsertRowid, u1.lastInsertRowid, 'Salam ! Tu as les cours de BD ? Je suis en révision 📖');
  insertMsg.run(u1.lastInsertRowid, u2.lastInsertRowid, 'Wa\'alaykum ! Oui je t\'envoie ça ce soir inchallah 🙏');
  insertMsg.run(u2.lastInsertRowid, u1.lastInsertRowid, 'JazakAllah khair ! Bon courage pour les exams 💪');
  insertMsg.run(u3.lastInsertRowid, u1.lastInsertRowid, 'Bonjour, je suis intéressée par ton livre d\'algorithmes, toujours disponible ?');

  // Marketplace de test
  const insertProduct = db.prepare(`
    INSERT INTO marketplace_products (user_id, title, price, category, description, condition, listing_type, contact_phone, location)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertProduct.run(u1.lastInsertRowid, 'Introduction aux Algorithmes - Cormen (3ème éd.)', 800, 'Informatique', 'Très bon état, quelques annotations au crayon, idéal pour L2/L3 Informatique', 'bon', 'livre', '+213550000001', 'Bibliothèque centrale');
  insertProduct.run(u2.lastInsertRowid, 'Calculatrice Casio FX-991EX (ClassWiz)', 1200, 'Mathématiques', 'Achetée l\'an dernier, fonctionne parfaitement. Idéale pour Maths/Physique', 'excellent', 'materiel', '+213550000002', 'Campus central');
  insertProduct.run(u3.lastInsertRowid, 'Atlas d\'Anatomie Humaine - Netter (6ème éd.)', 2500, 'Médecine', 'Livre indispensable pour les étudiants en médecine, très bon état', 'bon', 'livre', '+213550000003', 'Faculté de médecine');
  insertProduct.run(u4.lastInsertRowid, 'Code Civil Algérien annoté 2024', 600, 'Droit', 'Édition récente avec les dernières modifications législatives', 'neuf', 'livre', '+213550000004', 'Faculté de droit');
  insertProduct.run(u2.lastInsertRowid, 'Clé USB SanDisk 64GB', 400, 'Informatique', 'USB 3.0, vitesse rapide, comme neuve', 'excellent', 'materiel', '+213550000002', 'Résidence universitaire');

  // Skills de test
  const insertSkill = db.prepare('INSERT OR IGNORE INTO skills (skill_name) VALUES (?)');
  ['Python', 'JavaScript', 'C++', 'Java', 'Réseaux', 'Base de données', 'IA', 'Cybersécurité', 'Web', 'Linux'].forEach(s => insertSkill.run(s));

  const skillIds = db.prepare('SELECT id FROM skills WHERE skill_name IN (?, ?, ?)').all('Python', 'JavaScript', 'IA');
  skillIds.forEach(s => db.prepare('INSERT OR IGNORE INTO user_skills VALUES (?, ?)').run(u1.lastInsertRowid, s.id));

  console.log(`✅ Données de test insérées :
   - 4 utilisateurs (mot de passe test: "password123")
   - ${db.prepare('SELECT COUNT(*) as c FROM posts').get().c} posts
   - ${db.prepare('SELECT COUNT(*) as c FROM marketplace_products').get().c} produits marketplace
   - ${db.prepare('SELECT COUNT(*) as c FROM messages').get().c} messages`);
} else {
  console.log(`ℹ️  Tables déjà peuplées (${usersExist} utilisateurs existants)`);
}

const adminExists = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(ADMIN_EMAIL);
if (!adminExists) {
  db.prepare(`
    INSERT INTO users (fullname, email, password, faculty, specialty, bio, avatar_initials, role, account_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'Administration Campus Connect',
    ADMIN_EMAIL,
    hashPassword(ADMIN_PASSWORD),
    'Administration',
    'Super Admin',
    'Compte administrateur principal',
    'AD',
    'admin',
    'active'
  );
  console.log(`🔐 Compte admin créé: ${ADMIN_EMAIL}`);
}

// Résumé final
const tables = ['users', 'posts', 'post_likes', 'messages', 'marketplace_products', 'skills', 'user_skills'];
console.log('\n📊 Résumé de la base de données :');
tables.forEach(t => {
  const count = db.prepare(`SELECT COUNT(*) as c FROM ${t}`).get().c;
  console.log(`   ${t}: ${count} enregistrements`);
});

db.close();
console.log('\n✅ Migration terminée !');
