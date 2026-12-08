const { randomUUID } = require("node:crypto");
const db = require("../database/db");
const ExcelJS = require("exceljs");
const {
  businessDate,
  businessTime,
  weekday,
  displayDate,
} = require("../utils/time");
const { estadoAsistencia, getFullName } = require("../utils/helpers");
const { AppError } = require("../utils/errors");
const { audit } = require("./audit.service");
const { hasPermission } = require("./auth.service");
const notifications = require("./notifications.service");
const { renderReportSections } = require("./report-generator");
function register(code, req, date = new Date()) {
  let codigo = String(code || "")
    .trim()
    .toUpperCase();
  if (!codigo || codigo.length > 40)
    throw new AppError("Ingresa un código válido.");
  let justified = false;
  if (
    !db.prepare("SELECT 1 FROM usuarios WHERE codigo=?").get(codigo) &&
    codigo.endsWith("J")
  ) {
    codigo = codigo.slice(0, -1);
    justified = true;
  }
  if (justified && !hasPermission(req.session?.role, "asistencias:justify"))
    throw new AppError(
      "La justificación requiere una cuenta autorizada. Registra la asistencia con el código habitual.",
      403,
    );
  const user = db.prepare("SELECT * FROM usuarios WHERE codigo=?").get(codigo);
  if (!user) throw new AppError("Código no encontrado.", 404);
  if (user.archived_at) throw new AppError("Este estudiante está archivado. Restáuralo para registrar nuevas asistencias.", 409);
  const day = businessDate(date),
    time = businessTime(date),
    shift = user.turno || "docente";
  const record = {
    id: randomUUID(),
    user_uid: user.uid,
    student_code: codigo,
    name_snapshot: getFullName(user),
    cycle_snapshot: user.ciclo || "",
    shift_snapshot: shift,
    business_date: day,
    arrival_time: time,
    arrived_at: date.toISOString(),
    status: justified
      ? "tardanza_justificada"
      : user.rol === "estudiante"
        ? estadoAsistencia(user.ciclo, String(user.turno).toLowerCase(), time)
        : "registrado",
  };
  let queued = 0;
  // Store the attendance and notification jobs together. A disabled transport never prevents registration.
  db.transaction(() => {
    const previous = db.prepare(
      "SELECT id, arrival_time, status FROM attendance WHERE user_uid=? AND business_date=? AND shift_snapshot=?",
    ).get(user.uid, day, shift);
    if (previous?.arrival_time && !isAbsent(previous.status))
      throw new AppError("Ya existe un registro de asistencia para esta fecha y turno.", 409);
    const opened = db.prepare(
      "SELECT 1 FROM attendance WHERE business_date=? AND cycle_snapshot=? COLLATE NOCASE AND shift_snapshot=? LIMIT 1",
    ).get(day, record.cycle_snapshot, shift);
    if (previous) record.id = previous.id;
    db.prepare(`INSERT INTO attendance(id,user_uid,student_code,name_snapshot,cycle_snapshot,shift_snapshot,business_date,arrival_time,arrived_at,status,source)
      VALUES(@id,@user_uid,@student_code,@name_snapshot,@cycle_snapshot,@shift_snapshot,@business_date,@arrival_time,@arrived_at,@status,'operador')
      ON CONFLICT(user_uid,business_date,shift_snapshot) DO UPDATE SET
        arrival_time=excluded.arrival_time, arrived_at=excluded.arrived_at, status=excluded.status, justification='', source='operador'`).run(record);
    if (!opened && user.rol === "estudiante") {
      const students = db.prepare(`SELECT * FROM usuarios WHERE rol='estudiante' AND archived_at IS NULL
        AND ciclo=? COLLATE NOCASE AND turno=? AND uid<>?`).all(record.cycle_snapshot, shift, user.uid);
      const insert = db.prepare(`INSERT INTO attendance(id,user_uid,student_code,name_snapshot,cycle_snapshot,shift_snapshot,business_date,status,source)
        VALUES(?,?,?,?,?,?,?,'falta','lista')`);
      const dayName = weekday(date);
      for (const student of students) {
        const days = JSON.parse(student.dias_asistencia || "[]");
        if (!days.length || days.includes(dayName))
          insert.run(randomUUID(), student.uid, student.codigo, getFullName(student), student.ciclo, shift, day);
      }
    }
    try {
      queued = notifications.notifyAttendance(record, user);
    } catch (e) {
      audit(
        req,
        "notificacion_pendiente_configuracion",
        "asistencia",
        record.id,
        { mensaje: e.message },
      );
    }
    audit(req, "registrar", "asistencia", record.id, { codigo });
  }).immediate();
  const days = JSON.parse(user.dias_asistencia || "[]");
  const scheduled = !days.length || days.includes(weekday(date));
  return {
    exito: true,
    nombre: record.name_snapshot,
    hora: `${displayDate(day)} ${time}`,
    estado: record.status,
    ciclo: user.ciclo,
    turno: user.turno,
    rol: user.rol,
    whatsappEnviado: false,
    notificacionesEnCola: queued,
    mensajeAdicional: scheduled ? null : "Registrado fuera del día programado.",
  };
}
function list(day = businessDate(), cycle = "", shift = "") {
  if (
    typeof day !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(Date.parse(day)) ||
    new Date(day + "T00:00:00Z").toISOString().slice(0, 10) !== day
  )
    throw new AppError("Fecha inválida.");
  if (!["", "mañana", "tarde", "docente"].includes(shift))
    throw new AppError("Selecciona un turno válido.");
  return db
    .prepare(
      "SELECT * FROM attendance WHERE business_date=? AND (?='' OR UPPER(cycle_snapshot)=UPPER(?)) AND (?='' OR shift_snapshot=?) ORDER BY arrived_at DESC,name_snapshot",
    )
    .all(day, cycle, cycle, shift, shift)
    .map(row => {
      if (row.status === "justificada")
        row.status = row.arrival_time ? "tardanza_justificada" : "falta_justificada";
      return row;
    });
}
function workbook(day, cycle = "", shift = "") {
  const rows = list(day, cycle, shift),
    wb = new ExcelJS.Workbook(),
    sheet = wb.addWorksheet("Asistencias");
  sheet.columns = [
    { header: "CÓDIGO", key: "student_code", width: 18 },
    { header: "ESTUDIANTE / DOCENTE", key: "name_snapshot", width: 40 },
    { header: "CICLO", key: "cycle_snapshot", width: 22 },
    { header: "TURNO", key: "shift_snapshot", width: 14 },
    { header: "FECHA", key: "business_date", width: 16 },
    { header: "HORA", key: "arrival_time", width: 12 },
    { header: "ESTADO", key: "status", width: 18 },
  ];
  sheet.addRows(rows.map(row => ({ ...row, status: row.status.replaceAll("_", " ") })));
  sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  sheet.getRow(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF0A2240" },
  };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = "A1:G1";
  return wb;
}
function imageSections(day, cycle = "", shift = "") {
  const groups = new Map();
  for (const row of list(day, cycle, shift)) {
    const teacher = row.shift_snapshot === "docente";
    const key = JSON.stringify([row.cycle_snapshot, row.shift_snapshot]);
    if (!groups.has(key))
      groups.set(key, {
        title: teacher
          ? "REGISTRO DE ASISTENCIA - DOCENTES"
          : `REGISTRO DE ASISTENCIA - ${row.cycle_snapshot.toUpperCase()} - ${row.shift_snapshot.toUpperCase()}`,
        turno: teacher ? "docentes" : row.shift_snapshot,
        headers: [
          "N°",
          "ESTUDIANTE",
          "TURNO",
          "CICLO",
          new Date(day + "T12:00:00Z")
            .toLocaleDateString("es-PE", { timeZone: "UTC", weekday: "long" })
            .toUpperCase() +
            " " +
            day.slice(8),
        ],
        rows: [],
      });
    const match = /^(\d{2}):(\d{2})$/.exec(row.arrival_time || "");
    const hour = match
      ? `${String(Number(match[1]) % 12 || 12).padStart(2, "0")}:${match[2]}${Number(match[1]) >= 12 ? "PM" : "AM"}`
      : row.arrival_time || "-";
    groups.get(key).rows.push({
      nombre: row.name_snapshot,
      hora: row.status === "falta_justificada" ? "F. JUSTIFICADA"
        : row.status === "tardanza_justificada" ? `${hour} (J)`
        : row.status === "falta" ? "FALTA" : hour,
      status: teacher && row.status === "registrado" ? "docente" : row.status,
    });
  }
  return [...groups.values()]
    .sort((a, b) => a.title.localeCompare(b.title, "es"))
    .map((section) => ({
      ...section,
      rows: section.rows
        .sort((a, b) =>
          a.nombre.localeCompare(b.nombre, "es", { sensitivity: "base" }),
        )
        .map((r, i) => ({ ...r, n: String(i + 1) })),
    }));
}
function image(day = businessDate(), cycle = "", shift = "") {
  const sections = imageSections(day, cycle, shift);
  if (!sections.length)
    throw new AppError(
      "No hay asistencias registradas para esa fecha, ciclo y turno.",
      404,
    );
  return renderReportSections(sections);
}

function isAbsent(status) {
  return status === "falta" || status === "falta_justificada";
}
const edit = db.transaction((id, change, req) => {
  const row = db.prepare("SELECT * FROM attendance WHERE id=?").get(id);
  if (!row) throw new AppError("Registro no encontrado.", 404);
  let time = row.arrival_time, instant = row.arrived_at, status;
  if (change.justify === true) {
    if (!["tarde", "falta"].includes(row.status))
      throw new AppError("Solo puedes justificar una tardanza o una falta.", 409);
    status = row.status === "tarde" ? "tardanza_justificada" : "falta_justificada";
  } else if (Object.hasOwn(change, "arrival_time")) {
    time = change.arrival_time;
    if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
      throw new AppError("Ingresa una hora válida.");
    // Resolve the entered wall time in the academy's configured time zone.
    const wall = Date.parse(`${row.business_date}T${time}:00Z`);
    const probe = new Date(wall);
    const local = Date.parse(`${businessDate(probe)}T${businessTime(probe)}:00Z`);
    const date = new Date(wall + (wall - local));
    if (businessDate(date) !== row.business_date || businessTime(date) !== time)
      throw new AppError("Hora inválida para esta fecha.");
    instant = date.toISOString();
    status = row.shift_snapshot === "docente" ? "registrado"
      : estadoAsistencia(row.cycle_snapshot, row.shift_snapshot, time);
  } else {
    status = change.status;
    const allowed = row.shift_snapshot === "docente" ? ["registrado"]
      : ["puntual", "tolerancia", "tarde", "falta", "tardanza_justificada", "falta_justificada"];
    if (!allowed.includes(status)) throw new AppError("Selecciona un estado válido.");
  }
  if (isAbsent(status)) { time = null; instant = null; }
  db.prepare("UPDATE attendance SET status=?,arrival_time=?,arrived_at=?,justification='' WHERE id=?")
    .run(status, time, instant, id);
  audit(req, change.justify ? "justificar" : "editar", "asistencia", id, {
    estadoAnterior: row.status, estado: status, horaAnterior: row.arrival_time, hora: time,
  });
});
function remove(id, req) {
  return db.transaction(() => {
    const row = db.prepare("SELECT * FROM attendance WHERE id=?").get(id);
    if (!row) throw new AppError("Registro de asistencia no encontrado.", 404);
    const cancelledNotifications = notifications.cancelPendingAttendance(id);
    db.prepare("DELETE FROM attendance WHERE id=?").run(id);
    audit(req, "eliminar", "asistencia", id, {
      record: row,
      cancelledNotifications,
    });
    return { exito: true, cancelledNotifications };
  })();
}
module.exports = {
  register,
  list,
  workbook,
  imageSections,
  image,
  edit: edit.immediate,
  remove,
};
