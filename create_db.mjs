/**
 * Script de création de la base de données webapp.db
 * Charge formations.json + schéma SQL → SQLite
 */
import Database from 'better-sqlite3';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH   = path.join(__dirname, 'webapp.db');
const JSON_PATH = path.join(__dirname, 'formations.json');

console.log('📦 Création de webapp.db ...');

const db = new Database(DB_PATH);

// ── Activer les foreign keys et WAL mode ──
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ══════════════════════════════════════════
// SCHÉMA
// ══════════════════════════════════════════
db.exec(`
  -- Domaines (ex: Sciences et Technologies, Mathématiques et Informatique)
  CREATE TABLE IF NOT EXISTS domaines (
    id   INTEGER PRIMARY KEY AUTOINCREMENT,
    nom  TEXT NOT NULL UNIQUE
  );

  -- Départements
  CREATE TABLE IF NOT EXISTS departements (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    domaine_id INTEGER NOT NULL,
    nom        TEXT NOT NULL,
    FOREIGN KEY (domaine_id) REFERENCES domaines(id)
  );

  -- Filières / Formations
  CREATE TABLE IF NOT EXISTS filieres (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    departement_id  INTEGER NOT NULL,
    domaine_id      INTEGER NOT NULL,
    nom             TEXT NOT NULL,
    description     TEXT DEFAULT NULL,
    debouches       TEXT DEFAULT NULL,   -- JSON array
    FOREIGN KEY (departement_id) REFERENCES departements(id),
    FOREIGN KEY (domaine_id) REFERENCES domaines(id)
  );

  -- Spécialités d'une filière
  CREATE TABLE IF NOT EXISTS specialites (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    filiere_id INTEGER NOT NULL,
    nom        TEXT NOT NULL,
    FOREIGN KEY (filiere_id) REFERENCES filieres(id) ON DELETE CASCADE
  );

  -- Niveaux (L1, L2, L3)
  CREATE TABLE IF NOT EXISTS niveaux (
    id  INTEGER PRIMARY KEY AUTOINCREMENT,
    nom TEXT NOT NULL UNIQUE
  );

  -- Modules d'enseignement
  CREATE TABLE IF NOT EXISTS modules (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    filiere_id INTEGER NOT NULL,
    niveau_id  INTEGER NOT NULL,
    nom        TEXT NOT NULL,
    FOREIGN KEY (filiere_id) REFERENCES filieres(id) ON DELETE CASCADE,
    FOREIGN KEY (niveau_id)  REFERENCES niveaux(id)
  );

  -- Index pour recherche rapide
  CREATE INDEX IF NOT EXISTS idx_filieres_nom        ON filieres(nom);
  CREATE INDEX IF NOT EXISTS idx_filieres_domaine    ON filieres(domaine_id);
  CREATE INDEX IF NOT EXISTS idx_modules_filiere     ON modules(filiere_id);
  CREATE INDEX IF NOT EXISTS idx_specialites_filiere ON specialites(filiere_id);
`);

// ══════════════════════════════════════════
// DONNÉES DES NIVEAUX
// ══════════════════════════════════════════
const insertNiveau = db.prepare('INSERT OR IGNORE INTO niveaux (nom) VALUES (?)');
['L1', 'L2', 'L3'].forEach(n => insertNiveau.run(n));

// ══════════════════════════════════════════
// CHARGEMENT DU JSON
// ══════════════════════════════════════════
const formations = JSON.parse(readFileSync(JSON_PATH, 'utf-8'));

// Descriptions générées pour chaque département
const descriptions = {
  'Électrotechnique':     'Formation axée sur les systèmes électriques, les réseaux d\'énergie et les machines électriques.',
  'Génie Mécanique':      'Formation polyvalente en conception, fabrication et maintenance des systèmes mécaniques.',
  'Génie Civil':          'Formation en construction, structures, hydraulique et gestion de chantier.',
  'Informatique':         'Formation complète en algorithmique, développement logiciel, bases de données et intelligence artificielle.',
  'Mathématiques':        'Formation rigoureuse en analyse, algèbre, probabilités et calcul scientifique.',
  'Médecine':             'Formation médicale en biologie, anatomie, physiologie et sciences cliniques.',
  'Pharmacie':            'Formation en sciences pharmaceutiques, chimie médicale et pratique officinale.',
  'Chirurgie Dentaire':   'Formation en odontologie, prothèses dentaires et chirurgie buccale.',
  'Physique':             'Formation en physique théorique et expérimentale, nanophysique et spectroscopie.',
  'Chimie':               'Formation en chimie analytique, organique, inorganique et thermodynamique.',
  'Sciences Économiques': 'Formation en micro et macroéconomie, finance internationale et gestion.',
  'Sciences de Gestion':  'Formation en management, ressources humaines et stratégie d\'entreprise.',
  'Français':             'Formation en langue, littérature française, didactique et sciences du langage.',
  'Anglais':              'Formation en linguistique anglaise, civilisation, traduction et communication.',
  'Psychologie':          'Formation en psychologie clinique, du travail et de l\'éducation.',
  'Architecture':         'Formation en conception architecturale, urbanisme et développement durable.',
  'Géologie':             'Formation en géosciences, hydrogéologie, cartographie et SIG.',
  'Droit':                'Formation en droit public, droit privé et relations internationales.',
  'Sport':                'Formation en éducation physique, préparation sportive et sciences du mouvement.'
};

const debouches = {
  'Informatique':         '["Développeur logiciel","Ingénieur systèmes","Data scientist","Cybersécurité","DevOps"]',
  'Mathématiques':        '["Enseignant","Actuaire","Chercheur","Analyste de données","Biostatisticien"]',
  'Médecine':             '["Médecin généraliste","Spécialiste","Chercheur","Médecin urgentiste"]',
  'Électrotechnique':     '["Ingénieur électrique","Chef de projet","Maintenance industrielle"]',
  'Génie Mécanique':      '["Ingénieur mécanique","Concepteur","Bureau d\'études","Production"]',
  'Génie Civil':          '["Ingénieur BTP","Conducteur de travaux","Urbaniste","Géotechnicien"]',
  'Pharmacie':            '["Pharmacien","Chercheur en pharmacologie","Industrie pharmaceutique"]',
  'Chirurgie Dentaire':   '["Chirurgien dentiste","Spécialiste orthodontie","Chercheur"]',
  'Physique':             '["Physicien chercheur","Enseignant","Industrie spatiale","Radiologie"]',
  'Chimie':               '["Chimiste","Industrie pétrochimique","Environnement","Laboratoire"]',
  'Sciences Économiques': '["Économiste","Analyste financier","Consultant","Banquier"]',
  'Sciences de Gestion':  '["Manager","DRH","Directeur financier","Entrepreneur"]',
  'Français':             '["Enseignant","Journaliste","Traducteur","Éditeur"]',
  'Anglais':              '["Traducteur","Enseignant","Diplomate","Commercial international"]',
  'Psychologie':          '["Psychologue clinicien","Conseiller","RH","Chercheur"]',
  'Architecture':         '["Architecte","Urbaniste","Designer","Maître d\'œuvre"]',
  'Géologie':             '["Géologue","Hydrogéologue","Minier","SIG spécialiste"]',
  'Droit':                '["Avocat","Magistrat","Notaire","Juriste d\'entreprise"]',
  'Sport':                '["Éducateur sportif","Coach","Enseignant EPS","Préparateur physique"]'
};

// Inserts préparés
const insertDomaine     = db.prepare('INSERT OR IGNORE INTO domaines (nom) VALUES (?) RETURNING id');
const getDomaine        = db.prepare('SELECT id FROM domaines WHERE nom = ?');
const insertDept        = db.prepare('INSERT INTO departements (domaine_id, nom) VALUES (?, ?) RETURNING id');
const insertFiliere     = db.prepare('INSERT INTO filieres (departement_id, domaine_id, nom, description, debouches) VALUES (?, ?, ?, ?, ?) RETURNING id');
const insertSpecialite  = db.prepare('INSERT INTO specialites (filiere_id, nom) VALUES (?, ?)');
const getNiveau         = db.prepare('SELECT id FROM niveaux WHERE nom = ?');
const insertModule      = db.prepare('INSERT INTO modules (filiere_id, niveau_id, nom) VALUES (?, ?, ?)');

const fillDB = db.transaction(() => {
  for (const f of formations) {
    // Domaine
    let domaineRow = getDomaine.get(f.domaine);
    if (!domaineRow) {
      const r = insertDomaine.get(f.domaine);
      domaineRow = r ? r : getDomaine.get(f.domaine);
    }
    const domaineId = domaineRow.id;

    // Département
    const deptRow = insertDept.get(domaineId, f.departement);
    const deptId  = deptRow.id;

    // Filière
    const desc   = descriptions[f.departement] || `Formation en ${f.departement}`;
    const deb    = debouches[f.departement]    || '[]';
    const filRow = insertFiliere.get(deptId, domaineId, f.departement, desc, deb);
    const filId  = filRow.id;

    // Spécialités
    if (f.specialites) {
      for (const sp of f.specialites) {
        insertSpecialite.run(filId, sp);
      }
    }

    // Modules par niveau
    if (f.niveaux) {
      for (const [niveauNom, mods] of Object.entries(f.niveaux)) {
        const niveauRow = getNiveau.get(niveauNom);
        if (!niveauRow) continue;
        for (const modNom of mods) {
          insertModule.run(filId, niveauRow.id, modNom);
        }
      }
    }
  }
});

fillDB();

// ══════════════════════════════════════════
// VÉRIFICATION
// ══════════════════════════════════════════
const stats = {
  domaines:    db.prepare('SELECT COUNT(*) as c FROM domaines').get().c,
  departements:db.prepare('SELECT COUNT(*) as c FROM departements').get().c,
  filieres:    db.prepare('SELECT COUNT(*) as c FROM filieres').get().c,
  specialites: db.prepare('SELECT COUNT(*) as c FROM specialites').get().c,
  niveaux:     db.prepare('SELECT COUNT(*) as c FROM niveaux').get().c,
  modules:     db.prepare('SELECT COUNT(*) as c FROM modules').get().c,
};

console.log('✅ Base de données créée avec succès !');
console.log(`   📂 Fichier : ${DB_PATH}`);
console.log(`   🏛️  Domaines    : ${stats.domaines}`);
console.log(`   🏢 Départements: ${stats.departements}`);
console.log(`   🎓 Filières    : ${stats.filieres}`);
console.log(`   📌 Spécialités : ${stats.specialites}`);
console.log(`   📊 Niveaux     : ${stats.niveaux}`);
console.log(`   📚 Modules     : ${stats.modules}`);

// Test de recherche
const testSearch = db.prepare(`
  SELECT f.id, f.nom, d.nom as domaine FROM filieres f
  JOIN domaines d ON d.id = f.domaine_id
  WHERE f.nom LIKE ? LIMIT 3
`).all('%Info%');
console.log('\n🔍 Test recherche "Info":', testSearch.map(r => r.nom));

db.close();
