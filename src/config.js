const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const projectRoot = path.resolve(__dirname, "..");
const resolveProjectPath = (value) =>
  path.isAbsolute(value) ? value : path.resolve(projectRoot, value);
try {
  process.loadEnvFile(path.join(projectRoot, ".env"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const dataDir = resolveProjectPath(
  process.env.DATA_DIR || path.join(projectRoot, "data"),
);
fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const secretPath = path.join(dataDir, "session-secret.key");
if (!process.env.SESSION_SECRET && !fs.existsSync(secretPath))
  fs.writeFileSync(secretPath, crypto.randomBytes(48).toString("hex"), {
    mode: 0o600,
    flag: "wx",
  });
const sessionSecret =
  process.env.SESSION_SECRET || fs.readFileSync(secretPath, "utf8").trim();
if (Buffer.byteLength(sessionSecret) < 32)
  throw new Error("SESSION_SECRET necesita al menos 32 caracteres aleatorios.");
const recordsDir = resolveProjectPath(
  process.env.RECORDS_DIR ||
    (process.env.DATA_DIR
      ? path.join(dataDir, "registros")
      : path.join(projectRoot, "Registros")),
);
fs.mkdirSync(recordsDir, { recursive: true });
module.exports = {
  projectRoot,
  dataDir,
  recordsDir,
  sessionSecret,
  timezone: process.env.APP_TIMEZONE || "America/Lima",
  port: Number(process.env.PORT || 3001),
  production: process.env.NODE_ENV === "production",
  publicUrl: process.env.APP_URL || "",
  python:
    process.env.PYTHON_BIN ||
    (process.platform === "win32" ? "python" : "python3"),
};
