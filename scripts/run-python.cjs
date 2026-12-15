const { spawnSync } = require("node:child_process");
const path = require("node:path");
const config = require("../src/config");

const args = process.argv.slice(2);
if (!args.length) {
  console.error("Uso: node scripts/run-python.cjs <argumentos de Python>");
  process.exit(2);
}
const result = spawnSync(config.python, args, {
  cwd: path.resolve(__dirname, ".."),
  stdio: "inherit",
  shell: false,
  windowsHide: true,
});
if (result.error) {
  console.error(`No se pudo iniciar Python ("${config.python}"): ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
