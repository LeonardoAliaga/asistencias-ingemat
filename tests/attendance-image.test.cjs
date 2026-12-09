const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { randomUUID } = require("node:crypto");
const { createCanvas, loadImage } = require("@napi-rs/canvas");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ingemat-image-"));
process.env.DATA_DIR = dir;
process.env.DISABLE_MIGRATION_BACKUP = "1";
const db = require("../src/database/db");
const attendance = require("../src/services/attendance.service");
const { renderAttendanceImage } = require("../src/services/attendance-image");
const day = "2026-11-09";
for (const [code, name, shift, time, status] of [
  ["I1", "ZAPATA ANA", "mañana", "08:30", "puntual"],
  ["I2", "ALIAGA LEONARDO", "mañana", "08:35", "tolerancia"],
  ["I3", "MEDINA LUIS", "mañana", "08:40", "tarde"],
  ["I4", "PEREZ MARIA", "mañana", "09:00", "justificada"],
  ["I5", "ROJAS JOSE", "tarde", "15:00", "puntual"],
  ["D1", "DOCENTE CARLOS", "docente", "08:30", "registrado"],
]) {
  const uid = randomUUID();
  db.prepare(
    "INSERT INTO usuarios(codigo,nombre,apellido,rol,uid) VALUES(?,?,?,?,?)",
  ).run(code, name, "", shift === "docente" ? "docente" : "estudiante", uid);
  db.prepare(
    "INSERT INTO attendance(id,user_uid,student_code,name_snapshot,cycle_snapshot,shift_snapshot,business_date,arrival_time,arrived_at,status,source) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
  ).run(
    randomUUID(),
    uid,
    code,
    name,
    shift === "docente" ? "" : "ANUAL",
    shift,
    day,
    time,
    day + "T13:00:00Z",
    status,
    "operador",
  );
}
after(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
async function pixels(buffer) {
  const image = await loadImage(buffer),
    canvas = createCanvas(image.width, image.height),
    ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);
  return {
    width: canvas.width,
    height: canvas.height,
    color: (x, y) => [...ctx.getImageData(x, y, 1, 1).data],
  };
}
test("attendance image shows the academy palette, separate hours and status labels", async () => {
  const section = attendance.imageSections(day, "ANUAL", "mañana")[0];
  assert.equal(section.ciclo, "ANUAL");
  assert.equal(section.turno, "mañana");
  assert.deepEqual(
    section.rows.map((r) => r.nombre),
    ["ALIAGA LEONARDO", "MEDINA LUIS", "PEREZ MARIA", "ZAPATA ANA"],
  );
  assert.deepEqual(
    section.rows.map((r) => r.n),
    ["1", "2", "3", "4"],
  );
  assert.equal(section.rows[2].hora, "09:00 AM");
  assert.equal(section.rows[2].status, "tardanza_justificada");
  const { png, breaks } = await attendance.image(day, "ANUAL", "mañana");
  const image = await pixels(png);
  assert.deepEqual([image.width, image.height], [900, 430]);
  assert.deepEqual(image.color(4, 90), [206, 50, 59, 255]);
  assert.deepEqual(image.color(15, 90), [16, 44, 80, 255]);
  assert.deepEqual(image.color(635, 240), [255, 240, 203, 255]);
  assert.deepEqual(image.color(635, 282), [255, 226, 227, 255]);
  assert.deepEqual(image.color(635, 366), [225, 243, 233, 255]);
  assert.deepEqual(breaks, [262, 304, 346, 388]);
});
test("combined reports group cycles, shifts and teachers under one heading", async () => {
  assert.equal(attendance.imageSections(day).length, 3);
  const combined = await pixels((await attendance.image(day)).png);
  assert.deepEqual([combined.width, combined.height], [900, 690]);
  const teacher = await pixels(
    (await attendance.image(day, "", "docente")).png,
  );
  assert.deepEqual(teacher.color(635, 240), [225, 237, 249, 255]);
  assert.equal(
    attendance.workbook(day, "ANUAL", "tarde").getWorksheet(1).rowCount,
    2,
  );
  assert.equal(attendance.list(day, "ANUAL", "tarde")[0].student_code, "I5");
});
test("image export rejects empty selections, invalid filters and oversized images without truncation", async () => {
  assert.throws(() => attendance.image("2026-02-30"), /Fecha inválida/);
  assert.throws(() => attendance.image(day, "", "noche"), /turno válido/);
  assert.throws(() => attendance.image("2031-01-01"), /No hay asistencias/);
  const row = { nombre: "ANA", hora: "08:30 AM", status: "puntual", n: "1" };
  const section = {
    ciclo: "ANUAL",
    turno: "mañana",
    rows: Array(600).fill(row),
  };
  await assert.rejects(
    renderAttendanceImage(day, [section]),
    /demasiado largo/,
  );
  section.rows = Array(420).fill(row);
  section.rows[0] = { ...row, nombre: "VILLANUEVA ".repeat(12).trim() };
  const { png, breaks } = await renderAttendanceImage(day, [section]);
  assert.equal(breaks.length, 420);
  assert.equal(png.readUInt32BE(20), 16000);
  assert(breaks.every((y, i) => !i || y > breaks[i - 1]));
});
