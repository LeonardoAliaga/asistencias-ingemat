const { createCanvas, loadImage } = require("@napi-rs/canvas");
const { AppError } = require("../utils/errors");

function photoUrl(code, version) {
  return version
    ? `/api/usuarios/${encodeURIComponent(code)}/foto?v=${version}`
    : null;
}

function originalPhotoUrl(code, version) {
  return version
    ? `/api/usuarios/${encodeURIComponent(code)}/foto/original?v=${version}`
    : null;
}

// The editor sends only its square crop for the visible profile photo.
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

// Keep the full, uncropped composition so future edits always start from the
// original framing rather than from the previous 256x256 crop.
async function decodeOriginal(value) {
  if (value === null || value === undefined) return value;
  const invalid = () =>
    new AppError("No se pudo conservar la imagen original. Selecciona otra foto.");
  const match = /^data:image\/(?:jpeg|png|webp);base64,(.+)$/s.exec(
    typeof value === "string" ? value : "",
  );
  if (!match) throw invalid();

  const bytes = Buffer.from(match[1], "base64");
  if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw invalid();

  try {
    const image = await loadImage(bytes);
    const maxSide = 1600;
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    return canvas.toBuffer("image/jpeg", 92);
  } catch {
    throw invalid();
  }
}

module.exports = { decodeCrop, decodeOriginal, photoUrl, originalPhotoUrl };
