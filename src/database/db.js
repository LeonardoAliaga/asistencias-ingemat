const Database = require("better-sqlite3");
const fs = require("node:fs");
const path = require("node:path");
const { dataDir } = require("../config");
const dbPath = path.join(dataDir, "ingemat.db");
const existed = fs.existsSync(dbPath);
const db = new Database(dbPath);
fs.chmodSync(dbPath, 0o600);
db.pragma("foreign_keys = ON");
db.pragma("journal_mode = WAL");
db.pragma("busy_timeout = 5000");
// La tabla de control debe existir antes de consultar el estado de las migraciones.
// La migración 002 también la crea, pero las bases nuevas llegan aquí antes de ejecutarla.
db.exec("CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
let migrated = false;
try {
  migrated = !!db
    .prepare("SELECT version FROM schema_migrations WHERE version=2")
    .get();
} catch {}
if (!migrated && existed && !process.env.DISABLE_MIGRATION_BACKUP) {
  const backupDir = path.join(dataDir, "backups");
  fs.mkdirSync(backupDir, { recursive: true });
  db.prepare("VACUUM INTO ?").run(
    path.join(backupDir, "pre-v2-" + Date.now() + ".db"),
  );
}
db.exec(
  fs.readFileSync(path.join(__dirname, "migrations/001-legacy.sql"), "utf8"),
);
function addColumn(table, name, definition) {
  if (!db.pragma(`table_info(${table})`).some((c) => c.name === name))
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
}
for (const [table, name, definition] of [
  ["libros", "editorial", "TEXT DEFAULT ''"],
  ["evaluaciones", "tipo", "TEXT DEFAULT 'simulacro_estandar'"],
  ["evaluaciones", "totalPreguntasCuadernillo", "INTEGER DEFAULT NULL"],
  ["evaluaciones", "preguntasPorArea", "TEXT DEFAULT '{}'"],
  ["evaluaciones", "preguntasSinDescuento", "TEXT DEFAULT '{}'"],
  ["evaluaciones", "definition", "TEXT DEFAULT ''"],
  ["evaluaciones", "revision", "INTEGER DEFAULT 1"],
  ["evaluaciones", "estado", "TEXT DEFAULT 'legacy'"],
  ["respuestas_evaluacion", "area", "TEXT DEFAULT ''"],
  ["respuestas_evaluacion", "detail", "TEXT DEFAULT '{}'"],
  ["respuestas_evaluacion", "revision", "INTEGER DEFAULT 1"],
  ["usuarios", "uid", "TEXT DEFAULT ''"],
  ["usuarios", "area", "TEXT DEFAULT ''"],
  ["usuarios", "archived_at", "TEXT DEFAULT NULL"],
])
  addColumn(table, name, definition);
function runMigration(version, filename) {
  if (db.prepare("SELECT 1 FROM schema_migrations WHERE version=?").get(version))
    return;
  db.transaction(() => {
    db.exec(
      fs.readFileSync(path.join(__dirname, "migrations", filename), "utf8"),
    );
    if (version === 2)
      db.prepare(
        "INSERT OR IGNORE INTO schema_migrations(version) VALUES(2)",
      ).run();
  })();
}
runMigration(2, "002-v2.sql");
runMigration(3, "003-camera.sql");
runMigration(4, "004-scanner.sql");
runMigration(5, "005-import-history.sql");
addColumn("outbox", "contact_id", "TEXT DEFAULT NULL");
addColumn("outbox", "provider", "TEXT NOT NULL DEFAULT 'meta_cloud'");
db.exec(
  "CREATE INDEX IF NOT EXISTS outbox_provider_status ON outbox(provider,status,next_attempt_at)",
);
// One-time transition: preserve history without replaying paid-provider notices.
runMigration(6, "006-baileys.sql");
addColumn("omr_sheets", "layout_id", "TEXT DEFAULT NULL");
addColumn("exam_templates", "structure_fixed", "INTEGER NOT NULL DEFAULT 0");
addColumn("evaluaciones", "template_id", "TEXT DEFAULT NULL");
runMigration(7, "007-adaptive-omr.sql");
db.exec(`CREATE TABLE IF NOT EXISTS profile_photos (
  codigo TEXT PRIMARY KEY REFERENCES usuarios(codigo) ON UPDATE CASCADE ON DELETE CASCADE,
  version TEXT NOT NULL, image BLOB NOT NULL, original_image BLOB, crop_config TEXT DEFAULT NULL
)`);
addColumn("profile_photos", "original_image", "BLOB DEFAULT NULL");
addColumn("profile_photos", "crop_config", "TEXT DEFAULT NULL");
const uuid = require("node:crypto").randomUUID;
for (const row of db
  .prepare("SELECT codigo FROM usuarios WHERE uid='' OR uid IS NULL")
  .all())
  db.prepare("UPDATE usuarios SET uid=? WHERE codigo=?").run(
    uuid(),
    row.codigo,
  );
db.exec(
  "CREATE UNIQUE INDEX IF NOT EXISTS usuarios_uid ON usuarios(uid) WHERE uid <> ''",
);
db.prepare("INSERT OR IGNORE INTO schema_migrations(version) VALUES(2)").run();
db.prepare("DELETE FROM config_general WHERE clave='admin_password'").run();
module.exports = db;
