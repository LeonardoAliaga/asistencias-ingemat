const el = (id) => document.getElementById(id);
let image,
  change,
  loading,
  generation = 0;
let drag;

function draw() {
  const canvas = el("profile-preview"),
    ctx = canvas.getContext("2d");
  ctx.fillStyle = image ? "#fff" : "#edf2f8";
  ctx.fillRect(0, 0, 256, 256);
  if (!image) {
    ctx.fillStyle = "#60758d";
    ctx.textAlign = "center";
    ctx.font = "26px sans-serif";
    ctx.fillText("Sin foto", 128, 137);
    return;
  }
  const { x, y, size } = crop();
  ctx.drawImage(image, x, y, size, size, 0, 0, 256, 256);
}
function crop() {
  const size =
    Math.min(image.naturalWidth, image.naturalHeight) /
    Number(el("profile-zoom").value);
  return {
    size,
    x: ((image.naturalWidth - size) * Number(el("profile-x").value)) / 100,
    y: ((image.naturalHeight - size) * Number(el("profile-y").value)) / 100,
  };
}
function controls() {
  el("profile-adjust").hidden = !image;
  el("profile-remove").hidden = !image;
}
async function load(src, selected) {
  const token = ++generation;
  loading = true;
  el("profile-status").textContent = "Cargando foto…";
  try {
    const next = new Image();
    next.src = src;
    await next.decode();
    if (token !== generation) return;
    image = next;
    if (selected) change = true;
    el("profile-zoom").value = 1;
    el("profile-x").value = el("profile-y").value = 50;
    el("profile-status").textContent =
      "Arrastra la foto o usa los controles para ajustar el encuadre.";
    draw();
  } catch {
    if (token === generation)
      el("profile-status").textContent =
        "No se pudo leer la imagen. Prueba con otra foto JPG, PNG o WebP.";
  } finally {
    if (selected) URL.revokeObjectURL(src);
    if (token === generation) {
      loading = false;
      controls();
    }
  }
}
export function openPhotoEditor(user) {
  generation++;
  image = change = drag = undefined;
  loading = false;
  el("profile-status").textContent = "";
  controls();
  draw();
  if (user.foto) load(user.foto, false);
}
export function photoPayload() {
  if (loading) throw new Error("Espera a que termine de cargar la foto.");
  if (change === undefined) return {};
  return {
    foto: change === null ? null : el("profile-preview").toDataURL("image/png"),
  };
}
export function initPhotoEditor() {
  for (const id of ["profile-file", "profile-camera"]) {
    el(id).onchange = (event) => {
      const file = event.target.files[0];
      event.target.value = "";
      if (!file) return;
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        el("profile-status").textContent =
          "Selecciona una foto JPG, PNG o WebP.";
        return;
      }
      load(URL.createObjectURL(file), true);
    };
  }
  el("profile-remove").onclick = () => {
    generation++;
    loading = false;
    image = null;
    change = null;
    controls();
    draw();
    el("profile-status").textContent = "La foto se quitará al guardar.";
  };
  el("profile-adjust").oninput = () => {
    change = true;
    draw();
  };
  const canvas = el("profile-preview");
  canvas.onpointerdown = (e) => {
    if (!image || loading) return;
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, crop: crop() };
  };
  canvas.onpointermove = (e) => {
    if (!drag || !image) return;
    const scale = drag.crop.size / canvas.getBoundingClientRect().width;
    for (const [axis, delta, dimension] of [
      ["x", e.clientX - drag.x, image.naturalWidth],
      ["y", e.clientY - drag.y, image.naturalHeight],
    ]) {
      const span = dimension - drag.crop.size;
      if (span > 0)
        el("profile-" + axis).value =
          ((drag.crop[axis] - delta * scale) * 100) / span;
    }
    change = true;
    draw();
  };
  canvas.onlostpointercapture = () => {
    drag = null;
  };
}
