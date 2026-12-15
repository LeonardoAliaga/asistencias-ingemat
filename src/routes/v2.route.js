const express = require("express");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const multer = require("multer");
const db = require("../database/db");
const config = require("../config");
const {
  requireAdmin,
  requirePermission,
} = require("../middleware/auth.middleware");
const auth = require("../services/auth.service");
const { listPresets } = require("../services/exam-presets.service");
const evaluations = require("../services/evaluations.service");
const imports = require("../services/imports.service");
const scanner = require("../services/scanner.service").createScannerService();
scanner.recover();
const { photoUrl } = require("../services/profile-photo");
const attendance = require("../services/attendance.service");
const { normalizeDefinition } = require("../services/grading.service");
const { makePDF } = require("../services/omr-pdf.service");
const { makeAnswerKeyPDF } = require("../services/exam-answer-key-pdf.service");
const { adaptiveLayout } = require("../services/omr-adaptive-layout");
const { bookletLayouts, FORMATS } = require("../services/omr-booklet-layout");
const { layouts } = require("../services/omr-layout");
const { AppError } = require("../utils/errors");
const { audit } = require("../services/audit.service");
const { businessDate } = require("../utils/time");
const router = express.Router();
router.use("/whatsapp", require("./whatsapp-reports.route"));
const read = requirePermission("evaluaciones:read"),
  write = requirePermission("evaluaciones:write");
const tempDir = path.join(config.dataDir, "temp");
fs.mkdirSync(tempDir, { recursive: true });
const upload = multer({
  dest: tempDir,
  limits: { fileSize: 20 * 1024 * 1024, files: 10, fields: 5 },
});
router.get("/summary", (req, res) =>
  res.json({
    exito: true,
    version: "2.0.0",
    timezone: config.timezone,
    today: businessDate(),
    usuarios: db
      .prepare("SELECT COUNT(*) n FROM usuarios WHERE archived_at IS NULL")
      .get().n,
    evaluaciones: db
      .prepare("SELECT COUNT(*) n FROM evaluaciones WHERE estado!='archivado'")
      .get().n,
    asistencias: db
      .prepare("SELECT COUNT(*) n FROM attendance WHERE business_date=? AND status NOT IN ('falta','falta_justificada')")
      .get(businessDate()).n,
    pendientes: db
      .prepare(
        "SELECT COUNT(*) n FROM outbox WHERE provider='baileys' AND status IN ('pending','retry','unknown','failed')",
      )
      .get().n,
    imports: db
      .prepare(
        "SELECT COUNT(*) n FROM import_batches WHERE status IN ('queued','processing','review')",
      )
      .get().n,
  }),
);
router.get("/guide", (req, res) => res.json(require("../content/guide.json")));
router.get("/accounts", requireAdmin, (req, res) =>
  res.json(
    db
      .prepare(
        "SELECT id,username,role,active,must_change_password FROM accounts ORDER BY username",
      )
      .all(),
  ),
);
router.post("/accounts", requireAdmin, (req, res) => {
  const username = String(req.body.username || "")
      .trim()
      .toLowerCase(),
    role = req.body.role;
  if (!/^[a-z0-9._-]{3,40}$/.test(username) || !auth.permissions[role])
    throw new AppError("Usuario o rol inválido.");
  auth.validatePassword(req.body.password);
  if (db.prepare("SELECT 1 FROM accounts WHERE username=?").get(username))
    throw new AppError("El usuario ya existe.", 409);
  const result = db.transaction(() => {
    const insert = db
      .prepare(
        "INSERT INTO accounts(username,password_hash,role,must_change_password) VALUES(?,?,?,1)",
      )
      .run(username, auth.hashPassword(req.body.password), role);
    audit(req, "crear", "cuenta", insert.lastInsertRowid, { username, role });
    return insert;
  })();
  res.status(201).json({ exito: true });
});
router.patch("/accounts/:id", requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (id === req.session.accountId)
    throw new AppError("No puedes desactivar tu propia cuenta.");
  const row = db.prepare("SELECT * FROM accounts WHERE id=?").get(id);
  if (!row) throw new AppError("Cuenta no encontrada.", 404);
  db.transaction(() => {
    const sets = [];
    const values = [];
    if (req.body.password) {
      auth.validatePassword(req.body.password);
      sets.push("password_hash=?", "must_change_password=1");
      values.push(auth.hashPassword(req.body.password));
    }
    if (req.body.active !== undefined) {
      sets.push("active=?");
      values.push(req.body.active ? 1 : 0);
    }
    if (sets.length) {
      sets.push("token_version=token_version+1");
      db.prepare(`UPDATE accounts SET ${sets.join(",")} WHERE id=?`).run(
        ...values,
        id,
      );
    }
    audit(req, "actualizar", "cuenta", id);
  })();
  res.json({ exito: true });
});
router.get("/audit", requireAdmin, (req, res) =>
  res.json(
    db.prepare("SELECT * FROM audit_events ORDER BY id DESC LIMIT 200").all(),
  ),
);
router.post("/backup", requireAdmin, (req, res) => {
  const dir = path.join(config.dataDir, "backups");
  fs.mkdirSync(dir, { recursive: true });
  const filename = `ingemat-${Date.now()}.db`;
  const backupPath = path.join(dir, filename);
  try {
    db.prepare("VACUUM INTO ?").run(backupPath);
    audit(req, "backup", "config", filename);
  } catch (error) {
    fs.rmSync(backupPath, { force: true });
    throw error;
  }
  res.json({
    exito: true,
    filename,
    mensaje:
      "Copia consistente creada. Incluye también las carpetas imports, scanner y whatsapp y la clave de sesión en tu respaldo protegido.",
  });
});
router.get("/backups/:name", requireAdmin, (req, res) => {
  if (!/^ingemat-\d+\.db$/.test(req.params.name))
    throw new AppError("Nombre inválido.");
  res.download(path.join(config.dataDir, "backups", req.params.name));
});
router.get("/students", requirePermission("usuarios:read"), (req, res) => {
  const rows = db
    .prepare(
      "SELECT codigo,nombre,apellido,ciclo,turno,area,uid FROM usuarios WHERE rol='estudiante' AND archived_at IS NULL ORDER BY apellido,nombre",
    )
    .all();
  const canReadContacts = req.session.role === "admin";
  res.json(
    rows.map((u) => ({
      ...u,
      ...(canReadContacts
        ? {
            contacts: db
              .prepare(
                "SELECT id,name,phone,consent,active FROM contacts WHERE user_uid=?",
              )
              .all(u.uid),
          }
        : { contacts: [] }),
    })),
  );
});
router.patch("/students/:code", requireAdmin, (req, res) => {
  const code = req.params.code.toUpperCase(),
    area = String(req.body.area || "")
      .trim()
      .toUpperCase();
  if (area && !/^[A-Z0-9_-]{1,20}$/.test(area))
    throw new AppError("Código de área inválido.");
  if (
    !db
      .prepare(
        "UPDATE usuarios SET area=? WHERE codigo=? AND archived_at IS NULL",
      )
      .run(area, code).changes
  )
    throw new AppError("Estudiante no encontrado.", 404);
  audit(req, "actualizar_area", "usuario", code, { area });
  res.json({ exito: true });
});
router.post("/students/:code/contacts", requireAdmin, (req, res) => {
  const user = db
    .prepare("SELECT * FROM usuarios WHERE codigo=?")
    .get(req.params.code.toUpperCase());
  if (!user) throw new AppError("Estudiante no encontrado.", 404);
  const name = String(req.body.name || "").trim(),
    phone = String(req.body.phone || "").replace(/[\s()-]/g, "");
  if (!name || name.length > 100 || !/^\+[1-9]\d{7,14}$/.test(phone))
    throw new AppError("Indica nombre y teléfono internacional (+51...).");
  const id = randomUUID(),
    consent = req.body.consent === true ? 1 : 0;
  db.prepare(
    "INSERT INTO contacts(id,user_uid,name,phone,consent,consented_at) VALUES(?,?,?,?,?,?) ON CONFLICT(user_uid,phone) DO UPDATE SET name=excluded.name,consent=excluded.consent,consented_at=excluded.consented_at,active=1",
  ).run(
    id,
    user.uid,
    name,
    phone,
    consent,
    consent ? new Date().toISOString() : null,
  );
  audit(req, "guardar_contacto", "usuario", user.codigo, { consent });
  res.json({ exito: true });
});
router.delete("/contacts/:id", requireAdmin, (req, res) => {
  db.prepare("UPDATE contacts SET active=0,consent=0 WHERE id=?").run(
    req.params.id,
  );
  audit(req, "revocar_contacto", "contacto", req.params.id);
  res.json({ exito: true });
});
router.get(
  "/attendance/students",
  requirePermission("asistencias:write"),
  (req, res) => {
    res
      .set("Cache-Control", "no-store")
      .json(
        db
          .prepare(
            "SELECT codigo,nombre,apellido,ciclo,turno,p.version AS photo_version FROM usuarios LEFT JOIN profile_photos p USING(codigo) WHERE rol='estudiante' AND archived_at IS NULL ORDER BY apellido,nombre,codigo",
          )
          .all().map(({ photo_version, ...student }) => photo_version
            ? { ...student, foto: photoUrl(student.codigo, photo_version) }
            : student),
      );
  },
);
router.get("/attendance", requirePermission("reportes:read"), (req, res) =>
  res.json({
    exito: true,
    rows: attendance.list(
      req.query.date || businessDate(),
      String(req.query.ciclo || ""),
      String(req.query.turno || ""),
    ),
  }),
);
router.get(
  "/attendance/excel",
  requirePermission("reportes:read"),
  async (req, res) => {
    const day = req.query.date || businessDate();
    res
      .type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .attachment(`asistencias-${day}.xlsx`);
    await attendance
      .workbook(
        day,
        String(req.query.ciclo || ""),
        String(req.query.turno || ""),
      )
      .xlsx.write(res);
    res.end();
  },
);
router.get(
  "/attendance/image",
  requirePermission("reportes:read"),
  async (req, res) => {
    const { png } = await attendance.image(
      req.query.date || businessDate(),
      String(req.query.ciclo || ""),
      String(req.query.turno || ""),
    );
    res.set("Cache-Control", "no-store").type("image/png").send(png);
  },
);
router.post(
  "/attendance/:id/justify",
  requirePermission("asistencias:justify"),
  (req, res) => {
    attendance.edit(req.params.id, { justify: true }, req);
    res.json({ exito: true });
  },
);
router.patch(
  "/attendance/:id",
  requirePermission("asistencias:justify"),
  (req, res) => {
    attendance.edit(req.params.id, req.body || {}, req);
    res.json({ exito: true });
  },
);
router.delete(
  "/attendance/:id",
  requirePermission("asistencias:write"),
  (req, res) => res.json(attendance.remove(req.params.id, req)),
);
router.get("/exams", read, (req, res) =>
  res.json(
    db
      .prepare(
        "SELECT e.id,e.titulo,e.ciclo,e.fecha,e.estado,e.revision,e.template_id,e.numPreguntas,e.totalPreguntasCuadernillo,CASE WHEN e.definition!='' THEN json_extract(e.definition,'$.totalQuestions') ELSE NULL END AS physical_questions,COUNT(r.id) AS participants FROM evaluaciones e LEFT JOIN respuestas_evaluacion r ON r.evaluacion_id=e.id WHERE e.estado!='archivado' GROUP BY e.id ORDER BY e.creado_en DESC",
      )
      .all()
      .map((e) => ({
        ...e,
        definition: e.physical_questions
          ? { totalQuestions: e.physical_questions, summary: true }
          : null,
      })),
  ),
);
router.get("/exams/:id", read, (req, res) => {
  const exam = evaluations.getExam(req.params.id);
  const eligibleStudentCodes = evaluations
    .examStudents(exam)
    .map((u) => u.codigo);
  res.json({ ...exam, eligibleStudentCodes });
});
router.post("/exams", write, (req, res) =>
  res.status(201).json(evaluations.saveExam(req.body, req)),
);
router.put("/exams/:id", write, (req, res) =>
  res.json(evaluations.saveExam(req.body, req, req.params.id)),
);
router.patch("/exams/:id/all-cycles", write, (req, res) =>
  res.json(evaluations.enableAllCycles(req.params.id, req)),
);
router.post("/exams/:id/ready", write, (req, res) =>
  res.json(evaluations.readyExam(req.params.id, req)),
);
router.post("/exams/:id/revise-keys", write, (req, res) =>
  res.json(evaluations.reviseKeys(req.params.id, req.body, req)),
);
router.post("/exams/:id/grade", write, (req, res) =>
  res.json({
    exito: true,
    resultado: evaluations.saveGrade(req.params.id, req.body, req, {
      allowReplace: req.body.allowReplace === true,
      reason:
        req.body.reason || (req.body.allowReplace ? "" : "Registro manual"),
    }),
  }),
);
router.get("/exams/:id/results", read, (req, res) => {
  const exam = evaluations.getExam(req.params.id);
  const rows = db
    .prepare(
      "SELECT * FROM respuestas_evaluacion WHERE evaluacion_id=? ORDER BY puntajeTotal DESC,codigoEstudiante",
    )
    .all(exam.id);
  res.json({
    exito: true,
    exam,
    rows: rows.map((r) => ({
      ...r,
      detail: JSON.parse(r.detail || "{}"),
      respuestas: JSON.parse(r.respuestas || "{}"),
    })),
  });
});
router.delete("/exams/:id/student/:code/grade", requireAdmin, (req, res) => {
  res.json(evaluations.deleteStudentGrade(req.params.id, req.params.code, req));
});
router.get("/exams/:id/student/:code/responses", read, (req, res) => {
  const exam = evaluations.getExam(req.params.id);
  const code = String(req.params.code || "")
    .trim()
    .toUpperCase();
  const row = db
    .prepare(
      "SELECT area,respuestas,detail,revision FROM respuestas_evaluacion WHERE evaluacion_id=? AND codigoEstudiante=? ORDER BY id DESC LIMIT 1",
    )
    .get(exam.id, code);
  if (!row)
    throw new AppError(
      "Este alumno aún no tiene respuestas registradas en el simulacro.",
      404,
    );
  const detail = JSON.parse(row.detail || "{}");
  res.set("Cache-Control", "no-store").json({
    codigoEstudiante: code,
    area: row.area,
    form: detail.form || "A",
    revision: row.revision,
    respuestas: JSON.parse(row.respuestas || "{}"),
    source: detail.source || "histórico",
  });
});
router.get("/exams/:id/history/:code", read, (req, res) =>
  res.json(
    db
      .prepare(
        "SELECT revision,actor,reason,created_at,snapshot FROM grade_history WHERE evaluation_id=? AND student_code=? ORDER BY id DESC",
      )
      .all(req.params.id, req.params.code.toUpperCase()),
  ),
);
router.delete("/exams/:id/permanent", requireAdmin, (req, res) => {
  res.json(
    require("../services/exam-delete.service").deleteExam(
      req.params.id,
      req.body?.confirmation,
      req,
    ),
  );
});
router.delete("/exams/:id", write, (req, res) => {
  db.prepare("UPDATE evaluaciones SET estado='archivado' WHERE id=?").run(
    req.params.id,
  );
  audit(req, "archivar", "evaluacion", req.params.id);
  res.json({ exito: true });
});
router.get("/exams/:id/sheets.pdf", write, async (req, res) => {
  const exam = evaluations.getExam(req.params.id);
  const students = req.query.code
    ? [
        evaluations.examStudents(exam, String(req.query.code).toUpperCase()),
      ].filter(Boolean)
    : evaluations.examStudents(exam);
  const bytes = await makePDF(exam, students, {
    form: String(req.query.form || "A"),
    mode: String(req.query.mode || "personalized"),
    format: String(req.query.format || "quarter-duplex"),
    count: Number(req.query.count ?? 4),
    edge: String(req.query.edge || "short"),
  });
  audit(req, "imprimir_cartillas", "evaluacion", exam.id, {
    estudiantes: students.length,
  });
  res.type("application/pdf").attachment("cartillas-ingemat.pdf").send(bytes);
});
router.get("/exams/:id/answer-key.pdf", read, async (req, res) => {
  const exam = evaluations.getExam(req.params.id);
  const bytes = await makeAnswerKeyPDF(exam);
  const name = exam.titulo
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 70)
    .toLowerCase();
  res
    .set("Cache-Control", "no-store")
    .type("application/pdf")
    .attachment(`claves-${name || "examen"}-${exam.fecha}.pdf`)
    .send(bytes);
});
router.get("/exams/:id/csv-template", write, (req, res) => {
  const exam = evaluations.getExam(req.params.id);
  const header = [
    "codigo",
    "area",
    "version",
    ...Array.from({ length: exam.definition.totalQuestions }, (_, i) => i + 1),
  ].join(",");
  res
    .type("text/csv")
    .attachment("plantilla-respuestas.csv")
    .send("\uFEFF" + header + "\r\n");
});
router.post("/exams/:id/import-csv", write, (req, res) =>
  res.json(imports.createCSV(req.params.id, req.body.csv, req)),
);
router.post(
  "/exams/:id/scan",
  write,
  upload.array("files", 10),
  (req, res, next) => {
    try {
      res.status(202).json(imports.createScan(req.params.id, req.files, req));
    } catch (e) {
      next(e);
    } finally {
      for (const f of req.files || [])
        if (fs.existsSync(f.path)) fs.unlinkSync(f.path);
    }
  },
);
// Automatic OMR upload: exam and geometry come from each registered QR.
router.post("/scans", write, upload.array("files", 10), (req, res, next) => {
  try {
    res.status(202).json(imports.createScan("", req.files, req));
  } catch (error) {
    next(error);
  } finally {
    for (const f of req.files || [])
      if (fs.existsSync(f.path)) fs.unlinkSync(f.path);
  }
});
router.get("/exams/:id/sheet-layout", write, (req, res) => {
  const { definition } = evaluations.getExam(req.params.id);
  if (!definition)
    throw new AppError("El examen no tiene un diseño de cartilla.");
  const format = req.query.format ?? "auto";
  let spec, pages;
  if (format === "auto") {
    spec = adaptiveLayout(definition);
    pages = spec.pages;
  } else if (format === "personalized") {
    pages = layouts(definition.totalQuestions);
    const { width, height } = pages[0];
    spec = {
      width,
      height,
      sheetWidth: width,
      sheetHeight: height,
      perSheet: 1,
      sides: 1,
    };
  } else {
    pages = bookletLayouts(definition, format);
    spec = FORMATS[format];
  }
  res.json({
    perSheet: spec.perSheet,
    sides: spec.sides,
    width: spec.width,
    height: spec.height,
    sheetWidth: spec.sheetWidth,
    sheetHeight: spec.sheetHeight,
    totalQuestions: definition.totalQuestions,
    questionsPerPage: pages.map((page) => page.bubbles.length),
  });
});
router.get("/scanner/devices", write, async (req, res) =>
  res.json(await scanner.discover(req.query.driver || "wia")),
);
router.get("/scanner/jobs", write, (req, res) =>
  res.json(scanner.list(String(req.query.examId || ""), req)),
);
router.post("/scanner/jobs", write, (req, res) =>
  res.status(202).json(scanner.start(req.body, req)),
);
router.post("/scanner/clear-failed", write, (req, res) =>
  res.json(scanner.clearFailed(String(req.body.examId || ""), req)),
);
router.post("/scanner/jobs/:id/cancel", write, (req, res) =>
  res.json(scanner.cancel(req.params.id, req)),
);
router.delete("/scanner/jobs/:id", write, (req, res) =>
  res.json(scanner.discard(req.params.id, req)),
);
router.get("/scanner/jobs/:id/file", write, (req, res) =>
  res.type("pdf").sendFile(scanner.download(req.params.id, req)),
);
router.post("/scanner/import", write, (req, res) =>
  res.status(202).json(scanner.processCaptures(req.body, req)),
);
router.get("/imports", read, (req, res) => res.json(imports.listBatches(req)));
router.post("/imports/clear-history", read, (req, res) =>
  res.json(imports.clearBatchHistory(req)),
);
router.post("/imports/restore-history", read, (req, res) =>
  res.json(imports.restoreBatchHistory(req)),
);
router.get("/imports/:id", read, (req, res) => {
  const b = imports.batchView(req.params.id);
  res.json({
    ...b,
    files: b.files.map((f) => ({ name: f.name })),
    result: {
      ...b.result,
      pages: b.result.pages?.map((p, i) => ({
        ...p,
        imagePath: undefined,
        imageUrl: p.imagePath
          ? `/api/v2/imports/${b.id}/pages/${i}/image`
          : null,
      })),
    },
  });
});
router.get("/imports/:id/pages/:index/image", read, (req, res) => {
  const b = imports.batch(req.params.id),
    p = b.result.pages?.[Number(req.params.index)];
  if (!p?.imagePath) throw new AppError("Imagen no disponible.", 404);
  const resolved = path.resolve(config.dataDir, p.imagePath);
  if (!resolved.startsWith(path.join(imports.root, b.id) + path.sep))
    throw new AppError("Ruta inválida.", 403);
  res.type("image/png").sendFile(resolved);
});
router.patch("/imports/:id/pages/:index", write, (req, res) =>
  res.json(
    imports.reviewPage(req.params.id, Number(req.params.index), req.body, req),
  ),
);
router.post("/imports/:id/refresh", write, (req, res) => {
  imports.refreshBatch(req.params.id, req);
  res.json({ exito: true });
});
router.post("/imports/:id/commit", write, (req, res) =>
  res.json({
    exito: true,
    results: imports.commitBatch(req.params.id, req.body, req),
  }),
);
router.get("/templates", read, (req, res) =>
  res.json([
    ...listPresets(),
    ...db
      .prepare("SELECT * FROM exam_templates ORDER BY name")
      .all()
      .map((t) => ({
        ...t,
        fixedStructure: !!t.structure_fixed,
        definition: JSON.parse(t.definition),
      })),
  ]),
);
router.post("/templates", write, (req, res) => {
  const name = String(req.body.name || "").trim();
  if (!name || name.length > 100)
    throw new AppError("Nombre de plantilla inválido.");
  const def = normalizeDefinition(req.body.definition, { complete: false }),
    id = randomUUID();
  db.prepare(
    "INSERT INTO exam_templates(id,name,definition,structure_fixed) VALUES(?,?,?,?)",
  ).run(
    id,
    name,
    JSON.stringify(def),
    req.body.fixedStructure === true ? 1 : 0,
  );
  audit(req, "guardar_plantilla", "plantilla", id);
  res.status(201).json({ exito: true, id });
});
router.use("/notifications", require("./notifications.route"));
router.scanner = scanner;
module.exports = router;
