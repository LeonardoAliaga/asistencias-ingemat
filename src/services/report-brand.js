const path = require("node:path");
const { loadImage } = require("@napi-rs/canvas");
const logoPath = path.join(__dirname, "../../Public/img/logo-examen.png");
let cached;
function loadLogo() {
  cached ??= loadImage(logoPath).catch(error => { cached = null; throw error; });
  return cached;
}
module.exports = { logoPath, loadLogo, navy: "#102c50", red: "#ce323b", pale: "#eef3f9" };
