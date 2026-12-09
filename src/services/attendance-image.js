const path = require("node:path");
const { createCanvas, loadImage } = require("@napi-rs/canvas");
const { AppError } = require("../utils/errors");

const width = 900;
const margin = 30;
const headerHeight = 144;
const sectionHeight = 76;
const rowHeight = 42;
const ink = "#102c50";
const states = {
  puntual: ["Puntual", "#e1f3e9", "#17613e"],
  tolerancia: ["Tolerancia", "#fff0cb", "#775006"],
  tarde: ["Tarde", "#ffe2e3", "#982d3e"],
  falta: ["Falta", "#e8ecf2", "#434f61"],
  falta_justificada: ["Falta justificada", "#fff0cb", "#775006"],
  tardanza_justificada: ["Tardanza justificada", "#fff0cb", "#775006"],
  registrado: ["Registrado", "#e1edf9", "#245887"],
};
let logo;

function nameLines(ctx, name) {
  const lines = [];
  let line = "";
  for (const word of name.split(/\s+/)) {
    const next = line ? line + " " + word : word;
    if (line && ctx.measureText(next).width > 390) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  return [...lines, line];
}

async function renderAttendanceImage(day, sections) {
  const measure = createCanvas(1, 1).getContext("2d");
  measure.font = "bold 17px sans-serif";
  let height = headerHeight + margin;
  let count = 0;
  const layout = sections.map((section) => {
    height += sectionHeight + 12;
    return section.rows.map((row) => {
      const lines = nameLines(measure, row.nombre);
      const h = rowHeight + 22 * (lines.length - 1);
      height += h;
      count++;
      return { row, lines, h };
    });
  });
  // Scale very long lists as one image, keeping the PDF breakpoints in image pixels.
  const scale = Math.min(1, 16000 / height);
  if (width * scale < 600)
    throw new AppError(
      "El reporte es demasiado largo para una imagen. Selecciona un ciclo y turno para reducirlo.",
    );
  logo ??= loadImage(
    path.join(__dirname, "../../Public/img/Logo 1x4.png"),
  ).catch((error) => {
    logo = undefined;
    throw error;
  });
  const brand = await logo;
  const canvas = createCanvas(
    Math.ceil(width * scale),
    Math.ceil(height * scale),
  );
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  ctx.textBaseline = "middle";
  function box(x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }
  function text(value, x, y, font, color, maxWidth, align = "left") {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value, x, y, maxWidth);
  }
  box(0, 0, width, height, "#ffffff");
  ctx.drawImage(brand, margin - 6, 6, 212, (212 * brand.height) / brand.width);
  const date = new Intl.DateTimeFormat("es-PE", {
    dateStyle: "full",
    timeZone: "UTC",
  }).format(new Date(day + "T12:00:00Z"));
  text(date, width - margin, 39, "bold 18px sans-serif", ink, 570, "right");
  box(0, 78, width, 66, ink);
  box(0, 78, 8, 66, "#ce323b");
  text(
    "Registro de asistencia",
    margin,
    111,
    "bold 31px sans-serif",
    "#ffffff",
    560,
  );
  text(
    count + (count === 1 ? " registro" : " registros"),
    width - margin,
    111,
    "18px sans-serif",
    "#dce9fb",
    200,
    "right",
  );

  let y = headerHeight;
  const breaks = [];
  layout.forEach((rows, index) => {
    const { ciclo, turno } = sections[index];
    const group = turno === "docente" ? "Docentes" : ciclo || "Sin ciclo";
    text(group, margin, y + 25, "bold 22px sans-serif", ink, 590);
    if (turno !== "docente")
      text(
        "Turno " + turno,
        width - margin,
        y + 25,
        "17px sans-serif",
        "#425a75",
        190,
        "right",
      );
    box(margin, y + 47, width - 2 * margin, 29, "#e4edf7");
    for (const [x, label] of [
      [42, "N.º"],
      [92, "APELLIDOS Y NOMBRES"],
      [501, "INGRESO"],
      [630, "ESTADO"],
    ])
      text(label, x, y + 62, "bold 13px sans-serif", "#3b536e", 320);
    y += sectionHeight;
    rows.forEach(({ row, lines, h }, i) => {
      if (i % 2) box(margin, y, width - 2 * margin, h, "#f5f8fc");
      const mid = y + h / 2;
      text(row.n, 42, mid, "15px sans-serif", "#546a83", 42);
      lines.forEach((line, j) =>
        text(
          line,
          92,
          mid + (j - (lines.length - 1) / 2) * 22,
          measure.font,
          ink,
          390,
        ),
      );
      text(row.hora || "—", 501, mid, "17px sans-serif", ink, 115);
      const [label, bg, fg] = states[row.status] || [
        row.status,
        "#e8ecf2",
        ink,
      ];
      ctx.font = "bold 15px sans-serif";
      const badgeWidth = Math.min(230, ctx.measureText(label).width + 26);
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect(630, mid - 13, badgeWidth, 26, 6);
      ctx.fill();
      text(label, 643, mid, ctx.font, fg, badgeWidth - 26);
      y += h;
      box(margin, y - 1, width - 2 * margin, 1, "#dce5ef");
      breaks.push(Math.round(y * scale));
    });
    y += 12;
  });
  return { png: canvas.toBuffer("image/png"), breaks };
}

module.exports = { renderAttendanceImage };
