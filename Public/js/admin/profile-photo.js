const el = (id) => document.getElementById(id);

let image;
let change;
let loading = false;
let generation = 0;
let drag = null;
let position = { x: 50, y: 50 };
let originalData = undefined;

function zoom() {
  return Number(el("profile-zoom").value);
}

function crop() {
  const size = Math.min(image.naturalWidth, image.naturalHeight) / zoom();
  return {
    size,
    x: ((image.naturalWidth - size) * position.x) / 100,
    y: ((image.naturalHeight - size) * position.y) / 100,
  };
}

function updateZoomLabel() {
  const output = el("profile-zoom-value");
  if (output) output.textContent = `${zoom().toFixed(2).replace(/\.00$/, "")}×`;
}

function draw() {
  const canvas = el("profile-preview");
  const ctx = canvas.getContext("2d");

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = image ? "#182d46" : "#edf2f8";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (image) {
    const { x, y, size } = crop();
    ctx.drawImage(
      image,
      x,
      y,
      size,
      size,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    return;
  }

  ctx.fillStyle = "#60758d";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "600 26px sans-serif";
  ctx.fillText("Sin foto", canvas.width / 2, canvas.height / 2);
}

function controls() {
  const hasImage = Boolean(image);
  el("profile-adjust").hidden = !hasImage;
  el("profile-remove").hidden = !hasImage;
  updateZoomLabel();
}

function setPositionFromDrag(deltaX, deltaY, baseCrop) {
  const rect = el("profile-preview").getBoundingClientRect();
  if (!rect.width || !image) return;

  const scale = baseCrop.size / rect.width;
  const xSpan = image.naturalWidth - baseCrop.size;
  const ySpan = image.naturalHeight - baseCrop.size;

  if (xSpan > 0) {
    position.x = Math.max(
      0,
      Math.min(100, ((baseCrop.x - deltaX * scale) * 100) / xSpan),
    );
  }
  if (ySpan > 0) {
    position.y = Math.max(
      0,
      Math.min(100, ((baseCrop.y - deltaY * scale) * 100) / ySpan),
    );
  }
}

async function load(src, selected, config = null) {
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
    if (config && Number.isFinite(Number(config.zoom))) {
      el("profile-zoom").value = Math.max(1, Math.min(4, Number(config.zoom)));
      position = {
        x: Math.max(0, Math.min(100, Number(config.x))),
        y: Math.max(0, Math.min(100, Number(config.y))),
      };
    } else {
      el("profile-zoom").value = 1;
      position = { x: 50, y: 50 };
    }
    updateZoomLabel();
    el("profile-status").textContent =
      "Arrastra la imagen para ajustar el encuadre.";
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
  image = undefined;
  change = undefined;
  originalData = undefined;
  drag = null;
  loading = false;
  position = { x: 50, y: 50 };
  el("profile-zoom").value = 1;
  el("profile-status").textContent = "";
  controls();
  draw();

  if (user.foto_original) load(user.foto_original, false, user.foto_config);
  else if (user.foto) load(user.foto, false, user.foto_config);
}

export function photoPayload() {
  if (loading) throw new Error("Espera a que termine de cargar la foto.");
  if (change === undefined) return {};

  return {
    foto:
      change === null
        ? null
        : el("profile-preview").toDataURL("image/png"),
    ...(change !== null && originalData ? { foto_original: originalData } : {}),
    ...(change !== null && image
      ? {
          foto_config: {
            zoom: zoom(),
            x: Number(position.x.toFixed(4)),
            y: Number(position.y.toFixed(4)),
          },
        }
      : {}),
  };
}

export function initPhotoEditor() {
  for (const id of ["profile-file", "profile-camera"]) {
    el(id).onchange = async (event) => {
      const file = event.target.files[0];
      event.target.value = "";
      if (!file) return;

      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        el("profile-status").textContent =
          "Selecciona una foto JPG, PNG o WebP.";
        return;
      }

      const token = ++generation;
      loading = true;
      originalData = undefined;
      el("profile-status").textContent = "Preparando foto…";
      try {
        const reader = new FileReader();
        const dataUrl = await new Promise((resolve, reject) => {
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });
        if (token !== generation) return;
        originalData = dataUrl;
        await load(URL.createObjectURL(file), true);
      } catch {
        if (token === generation) {
          loading = false;
          el("profile-status").textContent =
            "No se pudo preparar la imagen. Prueba con otra foto.";
          controls();
        }
      }
    };
  }

  el("profile-remove").onclick = () => {
    generation++;
    loading = false;
    image = null;
    change = null;
    originalData = undefined;
    drag = null;
    controls();
    draw();
    el("profile-status").textContent = "La foto se quitará al guardar.";
  };

  el("profile-zoom").oninput = () => {
    change = true;
    updateZoomLabel();
    draw();
  };

  const canvas = el("profile-preview");

  canvas.onpointerdown = (event) => {
    if (!image || loading) return;

    canvas.setPointerCapture(event.pointerId);
    drag = {
      x: event.clientX,
      y: event.clientY,
      crop: crop(),
    };
    canvas.classList.add("is-dragging");
  };

  canvas.onpointermove = (event) => {
    if (!drag || !image) return;

    setPositionFromDrag(
      event.clientX - drag.x,
      event.clientY - drag.y,
      drag.crop,
    );
    change = true;
    draw();
  };

  const endDrag = () => {
    drag = null;
    canvas.classList.remove("is-dragging");
  };

  canvas.onpointerup = endDrag;
  canvas.onpointercancel = endDrag;
  canvas.onlostpointercapture = endDrag;
}
