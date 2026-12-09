const { createCanvas, loadImage } = require("@napi-rs/canvas");
const { AppError } = require("../utils/errors");

function photoUrl(code, version) {
  return version
    ? `/api/usuarios/${encodeURIComponent(code)}/foto?v=${version}`
    : null;
}

// The editor sends only its square crop, never the original camera file.
async function decodeCrop(value) {
  if (value === null || value === undefined) return value;
  const invalid = () =>
    new AppError(
      "Selecciona una imagen y ajusta el encuadre antes de guardar.",
    );
  const prefix = "data:image/png;base64,";
  if (typeof value !== "string" || !value.startsWith(prefix)) throw invalid();
  const bytes = Buffer.from(value.slice(prefix.length), "base64");
  if (
    bytes.length < 33 ||
    !bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) ||
    bytes.toString("ascii", 12, 16) !== "IHDR" ||
    bytes.readUInt32BE(16) !== 256 ||
    bytes.readUInt32BE(20) !== 256
  )
    throw invalid();
  try {
    const image = await loadImage(bytes);
    const canvas = createCanvas(256, 256);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 256, 256);
    ctx.drawImage(image, 0, 0);
    return canvas.toBuffer("image/jpeg", 90);
  } catch {
    throw invalid();
  }
}
module.exports = { decodeCrop, photoUrl };
