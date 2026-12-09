// src/routes/evaluaciones.route.js
const express = require("express");
const ExcelJS = require("exceljs");
const db = require("../database/db.js");
const { getFullName } = require("../utils/helpers.js");

const router = express.Router();
const v2 = require("../services/evaluations.service");
const { businessDate } = require("../utils/time");
const { AppError } = require("../utils/errors");
const { photoUrl } = require("../services/profile-photo");
const { randomUUID } = require("node:crypto");
function ranks(rows) {
  let previous,
    rank = 0;
  return rows.map((r, i) => {
    if (r.puntajeTotal !== previous) rank = i + 1;
    previous = r.puntajeTotal;
    return { ...r, posicion: rank };
  });
}

// Helper para obtener una evaluación completa con sus respuestas
function getEvaluacionCompleta(id) {
  const evalRow = db.prepare("SELECT * FROM evaluaciones WHERE id = ?").get(id);
  if (!evalRow) return null;

  const respRows = db
    .prepare(
      "SELECT * FROM respuestas_evaluacion WHERE evaluacion_id = ? ORDER BY puntajeTotal DESC",
    )
    .all(id);

  let claves = {};
  try {
    claves = JSON.parse(evalRow.claves || "{}");
  } catch (e) {}

  let preguntasPorArea = {};
  try {
    preguntasPorArea = JSON.parse(evalRow.preguntasPorArea || "{}");
  } catch (e) {}

  let preguntasSinDescuento = {};
  try {
    preguntasSinDescuento = JSON.parse(evalRow.preguntasSinDescuento || "{}");
  } catch (e) {}

  const respuestasEstudiantes = ranks(respRows).map((r, i) => {
    let respuestas = {};
    try {
      respuestas = JSON.parse(r.respuestas || "{}");
    } catch (e) {}
    return {
      codigoEstudiante: r.codigoEstudiante,
      nombreEstudiante: r.nombreEstudiante,
      ciclo: r.ciclo,
      area: r.area || "",
      correctas: r.correctas,
      incorrectas: r.incorrectas,
      enBlanco: r.enBlanco,
      puntajeTotal: r.puntajeTotal,
      posicion: r.posicion || i + 1,
      respuestas,
    };
  });

  return {
    id: evalRow.id,
    titulo: evalRow.titulo,
    ciclo: evalRow.ciclo,
    fecha: evalRow.fecha,
    tipo: evalRow.tipo || "simulacro_estandar",
    numPreguntas: evalRow.numPreguntas,
    totalPreguntasCuadernillo:
      evalRow.totalPreguntasCuadernillo || evalRow.numPreguntas,
    puntajeCorrecta: evalRow.puntajeCorrecta,
    puntajeIncorrecta: evalRow.puntajeIncorrecta,
    claveRespuestas: claves,
    preguntasPorArea,
    preguntasSinDescuento,
    respuestasEstudiantes,
  };
}

// 1. GET /api/evaluaciones - Listar todas las evaluaciones
router.get("/", (req, res) => {
  try {
    const rows = db
      .prepare(
        "SELECT id FROM evaluaciones WHERE estado != 'archivado' ORDER BY creado_en DESC",
      )
      .all();
    const evaluaciones = rows
      .map((r) => getEvaluacionCompleta(r.id))
      .filter(Boolean);
    res.json({ exito: true, evaluaciones });
  } catch (err) {
    res.status(500).json({ exito: false, mensaje: err.message });
  }
});

// 2. POST /api/evaluaciones - Crear nueva evaluación / simulacro
router.post("/", (req, res) => {
  try {
    const {
      titulo,
      ciclo,
      fecha,
      tipo = "simulacro_estandar",
      numPreguntas,
      totalPreguntasCuadernillo,
      puntajeCorrecta,
      puntajeIncorrecta,
      claveRespuestas,
      preguntasPorArea,
      preguntasSinDescuento,
    } = req.body;

    if (!titulo || !ciclo) {
      return res.status(400).json({
        exito: false,
        mensaje: "Título y ciclo son obligatorios.",
      });
    }

    if (
      tipo !== "test" &&
      (!numPreguntas || (!claveRespuestas && !preguntasPorArea))
    ) {
      return res.status(400).json({
        exito: false,
        mensaje: "Faltan datos de preguntas o claves para crear la evaluación.",
      });
    }

    if (tipo !== "test") {
      const total = Number(totalPreguntasCuadernillo || numPreguntas);
      const areas =
        tipo === "simulacro_areas"
          ? Object.keys(preguntasPorArea || {}).map((code) => ({
              code,
              name: code,
              requiredQuestions: Number(numPreguntas),
            }))
          : [
              {
                code: "GENERAL",
                name: "General",
                requiredQuestions: Number(numPreguntas),
              },
            ];
      const questions = Array.from({ length: total }, (_, i) => i + 1);
      const rules = Object.fromEntries(
        areas.map((a) => [
          a.code,
          {
            questions:
              tipo === "simulacro_areas"
                ? Object.keys(preguntasPorArea[a.code] || {}).map(Number)
                : questions,
            selection: "fixed",
          },
        ]),
      );
      const keys = Object.fromEntries(
        questions.map((q) => [
          q,
          {
            answers: claveRespuestas?.[q] ? [claveRespuestas[q]] : [],
            noPenalty: !!preguntasSinDescuento?.[q],
          },
        ]),
      );
      const created = v2.saveExam(
        {
          titulo,
          ciclo,
          fecha,
          definition: {
            totalQuestions: total,
            areas,
            sections: [{ name: "General", questions, rules }],
            keys,
            scoring: {
              correct: Number(puntajeCorrecta),
              wrong: Number(puntajeIncorrecta),
              blank: 0,
            },
          },
        },
        req,
      );
      v2.readyExam(created.id, req);
      return res.json({
        exito: true,
        mensaje: "Evaluación creada y validada.",
        evaluacion: getEvaluacionCompleta(created.id),
      });
    }
    const newId = `EVAL-${randomUUID()}`;
    const fechaUsar = fecha || businessDate();
    const nPreg =
      tipo === "test"
        ? parseInt(numPreguntas, 10) || 20
        : parseInt(numPreguntas, 10) || 100;
    const totalCuadernillo = parseInt(totalPreguntasCuadernillo, 10) || nPreg;

    db.prepare(
      `
      INSERT INTO evaluaciones (id, titulo, ciclo, fecha, tipo, numPreguntas, totalPreguntasCuadernillo, puntajeCorrecta, puntajeIncorrecta, claves, preguntasPorArea, preguntasSinDescuento)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    ).run(
      newId,
      titulo.trim(),
      ciclo.trim(),
      fechaUsar,
      tipo,
      nPreg,
      totalCuadernillo,
      parseFloat(puntajeCorrecta) || (tipo === "test" ? 20 : 20),
      Math.abs(parseFloat(puntajeIncorrecta) || 0),
      JSON.stringify(claveRespuestas || {}),
      JSON.stringify(preguntasPorArea || {}),
      JSON.stringify(preguntasSinDescuento || {}),
    );

    const nuevaEval = getEvaluacionCompleta(newId);
    res.json({
      exito: true,
      mensaje: "Evaluación creada correctamente.",
      evaluacion: nuevaEval,
    });
  } catch (err) {
    console.error("Error al crear evaluación en SQLite:", err);
    res
      .status(err.status || 500)
      .json({
        exito: false,
        mensaje:
          err instanceof AppError ? err.message : "Error interno del servidor.",
      });
  }
});

// 3. DELETE /api/evaluaciones/:id - Eliminar evaluación
router.delete("/:id", (req, res) => {
  try {
    const { id } = req.params;
    const info = db
      .prepare("UPDATE evaluaciones SET estado='archivado' WHERE id=?")
      .run(id);

    if (info.changes === 0) {
      return res
        .status(404)
        .json({ exito: false, mensaje: "Evaluación no encontrada." });
    }

    res.json({ exito: true, mensaje: "Evaluación eliminada correctamente." });
  } catch (err) {
    console.error("Error al eliminar evaluación en SQLite:", err);
    res
      .status(err.status || 500)
      .json({
        exito: false,
        mensaje:
          err instanceof AppError ? err.message : "Error interno del servidor.",
      });
  }
});

// 4. POST /api/evaluaciones/:id/respuesta - Registrar respuestas o nota de alumno
router.post("/:id/respuesta", (req, res) => {
  try {
    const { id } = req.params;
    const { codigoEstudiante, respuestas, area = "", notaManual } = req.body;

    if (!codigoEstudiante) {
      return res.status(400).json({
        exito: false,
        mensaje: "El código de estudiante es obligatorio.",
      });
    }

    const codeUpper = String(codigoEstudiante).trim().toUpperCase();
    const usuario = db
      .prepare(
        "SELECT u.*, p.version AS photo_version FROM usuarios u LEFT JOIN profile_photos p ON p.codigo = u.codigo WHERE u.codigo = ?",
      )
      .get(codeUpper);

    if (!usuario) {
      return res.status(404).json({
        exito: false,
        mensaje: `El estudiante con código '${codigoEstudiante}' no existe.`,
      });
    }
    if (usuario.archived_at)
      return res.status(409).json({ exito: false, mensaje: "El estudiante está archivado. Restáuralo para registrar notas." });

    const evalObj = getEvaluacionCompleta(id);
    if (!evalObj) {
      return res
        .status(404)
        .json({ exito: false, mensaje: "Evaluación no encontrada." });
    }

    if (evalObj.tipo !== "test") {
      const row = v2.getExam(id);
      if (row.definition)
        return res.json({
          exito: true,
          resultado: v2.saveGrade(id, req.body, req, {
            allowReplace: req.body.allowReplace === true,
            reason: req.body.reason || "Registro manual",
          }),
        });
      return res
        .status(409)
        .json({
          exito: false,
          mensaje:
            "Este simulacro pertenece al formato anterior. Sus notas se conservan; crea una evaluación v2 para nuevas calificaciones.",
        });
    }
    let correctas = 0;
    let incorrectas = 0;
    let enBlanco = 0;
    let puntajeTotal = 0;
    const respuestasGuardar = respuestas || {};

    if (evalObj.tipo === "test") {
      // Test de calificación directa
      const notaNum = parseFloat(notaManual);
      if (
        !Number.isFinite(notaNum) ||
        notaNum < 0 ||
        notaNum > (evalObj.puntajeCorrecta || 20)
      ) {
        return res
          .status(400)
          .json({ exito: false, mensaje: "Ingresa una nota numérica válida." });
      }
      puntajeTotal = notaNum;
      correctas = notaNum;
      incorrectas = 0;
      enBlanco = 0;
    } else if (evalObj.tipo === "simulacro_areas") {
      // Simulacro con Áreas (A, B, C, D, E)
      const areaUsar = String(area || "")
        .trim()
        .toUpperCase();
      const clavesArea =
        evalObj.preguntasPorArea && evalObj.preguntasPorArea[areaUsar]
          ? evalObj.preguntasPorArea[areaUsar]
          : evalObj.claveRespuestas;

      const pregKeys = Object.keys(clavesArea);
      const sinDescuentoMap = evalObj.preguntasSinDescuento || {};

      if (pregKeys.length > 0) {
        pregKeys.forEach((qKey) => {
          const respAlumno = (respuestasGuardar[qKey] || "")
            .trim()
            .toUpperCase();
          const respOficial = (clavesArea[qKey] || "").trim().toUpperCase();
          const esSinDescuento = !!sinDescuentoMap[qKey];
          if (!respAlumno) {
            enBlanco++;
          } else if (respAlumno === respOficial) {
            correctas++;
            puntajeTotal += evalObj.puntajeCorrecta;
          } else {
            incorrectas++;
            if (!esSinDescuento) {
              puntajeTotal -= evalObj.puntajeIncorrecta;
            }
          }
        });
      } else {
        for (let i = 1; i <= evalObj.numPreguntas; i++) {
          const qKey = i.toString();
          const respAlumno = (respuestasGuardar[qKey] || "")
            .trim()
            .toUpperCase();
          const respOficial = (evalObj.claveRespuestas[qKey] || "")
            .trim()
            .toUpperCase();
          const esSinDescuento = !!sinDescuentoMap[qKey];
          if (!respAlumno) {
            enBlanco++;
          } else if (respAlumno === respOficial) {
            correctas++;
            puntajeTotal += evalObj.puntajeCorrecta;
          } else {
            incorrectas++;
            if (!esSinDescuento) {
              puntajeTotal -= evalObj.puntajeIncorrecta;
            }
          }
        }
      }

      puntajeTotal = parseFloat(puntajeTotal.toFixed(3));
    } else {
      // Simulacro Estándar
      const sinDescuentoMap = evalObj.preguntasSinDescuento || {};
      for (let i = 1; i <= evalObj.numPreguntas; i++) {
        const qKey = i.toString();
        const respAlumno = (respuestasGuardar[qKey] || "").trim().toUpperCase();
        const respOficial = (evalObj.claveRespuestas[qKey] || "")
          .trim()
          .toUpperCase();
        const esSinDescuento = !!sinDescuentoMap[qKey];
        if (!respAlumno) {
          enBlanco++;
        } else if (respAlumno === respOficial) {
          correctas++;
          puntajeTotal += evalObj.puntajeCorrecta;
        } else {
          incorrectas++;
          if (!esSinDescuento) {
            puntajeTotal -= evalObj.puntajeIncorrecta;
          }
        }
      }

      puntajeTotal = parseFloat(puntajeTotal.toFixed(3));
    }

    const nombreEstudiante =
      `${usuario.apellido}${usuario.apellido && usuario.nombre ? " " : ""}${usuario.nombre}`.trim();
    const cicloEstudiante = usuario.ciclo || evalObj.ciclo;
    const areaFinal = String(area || "")
      .trim()
      .toUpperCase();

    let miPosicion = 1;

    db.transaction(() => {
      db.prepare(
        "DELETE FROM respuestas_evaluacion WHERE evaluacion_id = ? AND codigoEstudiante = ?",
      ).run(id, codeUpper);

      db.prepare(
        `
        INSERT INTO respuestas_evaluacion (evaluacion_id, codigoEstudiante, nombreEstudiante, ciclo, area, correctas, incorrectas, enBlanco, puntajeTotal, respuestas)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      ).run(
        id,
        codeUpper,
        nombreEstudiante,
        cicloEstudiante,
        areaFinal,
        correctas,
        incorrectas,
        enBlanco,
        puntajeTotal,
        JSON.stringify(respuestasGuardar),
      );

      const respRows = db
        .prepare(
          "SELECT id, codigoEstudiante FROM respuestas_evaluacion WHERE evaluacion_id = ? ORDER BY puntajeTotal DESC",
        )
        .all(id);

      v2.rankExam(id);
      miPosicion = db
        .prepare(
          "SELECT posicion FROM respuestas_evaluacion WHERE evaluacion_id=? AND codigoEstudiante=?",
        )
        .get(id, codeUpper).posicion;
    })();

    const registroEstudiante = {
      codigoEstudiante: codeUpper,
      nombreEstudiante,
      ciclo: cicloEstudiante,
      area: areaFinal,
      respuestas: respuestasGuardar,
      correctas,
      incorrectas,
      enBlanco,
      puntajeTotal,
      posicion: miPosicion,
    };

    res.json({
      exito: true,
      mensaje: "Calificación registrada correctamente.",
      resultado: registroEstudiante,
    });
  } catch (err) {
    console.error("Error al registrar calificación en SQLite:", err);
    res
      .status(err.status || 500)
      .json({
        exito: false,
        mensaje:
          err instanceof AppError ? err.message : "Error interno del servidor.",
      });
  }
});

// 5. GET /api/evaluaciones/:id/ranking - Obtener Ranking de Evaluación
router.get("/:id/ranking", (req, res) => {
  try {
    const { id } = req.params;
    const { area } = req.query;
    const evalObj = getEvaluacionCompleta(id);

    if (!evalObj) {
      return res
        .status(404)
        .json({ exito: false, mensaje: "Evaluación no encontrada." });
    }

    let ranking = evalObj.respuestasEstudiantes;
    if (area && area.trim() !== "" && area.toUpperCase() !== "TODOS") {
      const areaFiltro = area.trim().toUpperCase();
      ranking = ranking
        .filter((r) => String(r.area || "").toUpperCase() === areaFiltro)
        .map((r) => ({ ...r }));
      ranking = ranks(ranking);
    }

    res.json({
      exito: true,
      evaluacion: {
        id: evalObj.id,
        titulo: evalObj.titulo,
        ciclo: evalObj.ciclo,
        fecha: evalObj.fecha,
        tipo: evalObj.tipo,
        numPreguntas: evalObj.numPreguntas,
        totalPreguntasCuadernillo: evalObj.totalPreguntasCuadernillo,
        puntajeCorrecta: evalObj.puntajeCorrecta,
        puntajeIncorrecta: evalObj.puntajeIncorrecta,
        preguntasPorArea: evalObj.preguntasPorArea,
      },
      ranking,
    });
  } catch (err) {
    console.error("Error al obtener ranking:", err);
    res
      .status(err.status || 500)
      .json({
        exito: false,
        mensaje:
          err instanceof AppError ? err.message : "Error interno del servidor.",
      });
  }
});

// 6. GET /api/evaluaciones/:id/excel - Exportar Cuadro de Notas a Excel
router.get("/:id/excel", async (req, res) => {
  try {
    const { id } = req.params;
    const area = String(req.query.area || "").trim().toUpperCase();
    const cycle = String(req.query.cycle || "").trim();
    const evalObj = getEvaluacionCompleta(id);

    if (!evalObj) {
      return res.status(404).send("Evaluación no encontrada.");
    }

    const rows = evalObj.respuestasEstudiantes;
    const workbook = new ExcelJS.Workbook();
    const sheets = [{ area: area === "TODOS" ? "" : area, cycle }];
    if (!evalObj.ciclo && !sheets[0].area && !cycle) {
      for (const code of new Set(rows.map((row) => row.area).filter(Boolean)))
        sheets.push({ area: code, cycle: "" });
      for (const name of new Set(rows.map((row) => row.ciclo).filter(Boolean)))
        sheets.push({ area: "", cycle: name });
    }
    for (const [index, filters] of sheets.entries()) {
      const estudiantes = ranks(rows.filter((row) =>
        (!filters.area || row.area?.toUpperCase() === filters.area) &&
        (!filters.cycle || row.ciclo === filters.cycle),
      ));
      const label = [filters.area && `Área ${filters.area}`, filters.cycle]
        .filter(Boolean).join(" · ") || "General";
      const sheetName = index === 0
        ? `Ranking ${label.replace(/[\\/:?*\[\]]/g, "-").replace(/'+$/, "")}`.slice(0, 31).replace(/'+$/, "")
        : `${index} ${label.replace(/[\\/:?*\[\]]/g, "-")}`.slice(0, 31).replace(/'+$/, "");
      const tituloBanner = `ACADEMIA PREUNIVERSITARIA INGEMAT - CUADRO DE MÉRITO · ${label.toUpperCase()}`;
      const sheet = workbook.addWorksheet(sheetName);

      // Ancho de Columnas
      sheet.columns = [
        { key: "posicion", width: 14 },
        { key: "nombreEstudiante", width: 42 },
        { key: "area", width: 14 },
        { key: "correctas", width: 14 },
        { key: "incorrectas", width: 14 },
        { key: "enBlanco", width: 14 },
        { key: "puntajeTotal", width: 18 },
        { key: "ciclo", width: 20 },
      ];

      // Banner de Título
      sheet.mergeCells("A1:H1");
      const titleCell = sheet.getCell("A1");
      titleCell.value = tituloBanner;
      titleCell.font = {
        name: "Arial",
        size: 13,
        bold: true,
        color: { argb: "FFFFFFFF" },
      };
      titleCell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF102C50" },
      };
      titleCell.alignment = { horizontal: "center", vertical: "middle" };
      titleCell.border = { bottom: { style: "medium", color: { argb: "FFCE323B" } } };
      sheet.getRow(1).height = 34;

      // Metadatos
      sheet.mergeCells("A2:H2");
      const subTitleCell = sheet.getCell("A2");
      subTitleCell.value = `EXAMEN: ${evalObj.titulo.toUpperCase()} | CICLO: ${filters.cycle || evalObj.ciclo || "Todos los ciclos"} | FECHA: ${evalObj.fecha} | PREGUNTAS: ${evalObj.numPreguntas}`;
      subTitleCell.font = {
        name: "Arial",
        size: 10,
        bold: true,
        color: { argb: "FF475569" },
      };
      subTitleCell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFF1F5F9" },
      };
      subTitleCell.alignment = { horizontal: "center", vertical: "middle" };
      sheet.getRow(2).height = 22;

      sheet.getRow(3).height = 10;

      // Cabecera
      const headers = [
        "POSICIÓN",
        "ESTUDIANTE",
        "ÁREA",
        "CORRECTAS",
        "INCORRECTAS",
        "EN BLANCO",
        "PUNTAJE TOTAL",
        "CICLO",
      ];
      const headerRow = sheet.getRow(4);
      headerRow.height = 28;

      headers.forEach((h, idx) => {
        const cell = headerRow.getCell(idx + 1);
        cell.value = h;
        cell.font = {
          name: "Arial",
          size: 10,
          bold: true,
          color: { argb: "FFFFFFFF" },
        };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFB72107" },
        };
        cell.alignment = { horizontal: "center", vertical: "middle" };
        cell.border = {
          top: { style: "thin", color: { argb: "FFCBD5E1" } },
          bottom: { style: "medium", color: { argb: "FF0F172A" } },
          left: { style: "thin", color: { argb: "FFCBD5E1" } },
          right: { style: "thin", color: { argb: "FFCBD5E1" } },
        };
      });

      // Filas
      estudiantes.forEach((item, index) => {
        const pos = item.posicion || index + 1;
        let posText = `#${pos}`;
        if (pos === 1) posText = "🥇 1°";
        if (pos === 2) posText = "🥈 2°";
        if (pos === 3) posText = "🥉 3°";

        const row = sheet.addRow([
          posText,
          item.nombreEstudiante,
          item.area ? `Área ${item.area}` : "-",
          evalObj.tipo === "test" ? "-" : item.correctas,
          evalObj.tipo === "test" ? "-" : item.incorrectas,
          evalObj.tipo === "test" ? "-" : item.enBlanco,
          item.puntajeTotal,
          item.ciclo || "-",
        ]);

        row.height = 22;
        let rowBg = pos % 2 === 0 ? "FFF8FAFC" : "FFFFFFFF";

        if (pos === 1) {
          rowBg = "FFFFF9C3";
        } else if (pos === 2) {
          rowBg = "FFF1F5F9";
        } else if (pos === 3) {
          rowBg = "FFFFEDD5";
        }

        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: rowBg },
          };
          cell.font = {
            name: "Arial",
            size: 10,
            bold: colNumber === 1 || colNumber === 7 || pos <= 3,
            color: { argb: colNumber === 7 ? "FFB72107" : "FF0F172A" },
          };
          cell.alignment = {
            horizontal: colNumber === 2 ? "left" : "center",
            vertical: "middle",
          };
          cell.border = {
            bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
            left: { style: "thin", color: { argb: "FFCBD5E1" } },
            right: { style: "thin", color: { argb: "FFCBD5E1" } },
          };
        });
      });
    }

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Ranking_${evalObj.titulo.replace(/[^a-zA-Z0-9]/g, "_")}.xlsx"`,
    );

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error("Error al exportar Excel de evaluación en SQLite:", err);
    res.status(500).send("Error interno al generar el archivo Excel.");
  }
});

// 7. GET /api/evaluaciones/tareas/list - Listar Tareas Registradas
router.get("/tareas/list", (req, res) => {
  try {
    const tareaRows = db
      .prepare("SELECT * FROM tareas ORDER BY creado_en DESC")
      .all();
    const getRegs = db.prepare(
      "SELECT id, codigoEstudiante, nombreEstudiante, nota, estado FROM registros_tarea WHERE tarea_id = ?",
    );

    const tareas = tareaRows.map((t) => ({
      id: t.id,
      curso: t.curso,
      ciclo: t.ciclo,
      fecha: t.fecha,
      tipoEvaluacion: t.tipoEvaluacion,
      registros: getRegs.all(t.id),
    }));

    res.json({ exito: true, tareas });
  } catch (err) {
    res.status(500).json({ exito: false, mensaje: err.message });
  }
});

// 8. POST /api/evaluaciones/tareas - Registrar Tarea y Calificación
router.post("/tareas", (req, res) => {
  try {
    const { curso, ciclo, fecha, tipoEvaluacion, registros } = req.body;

    if (!curso || !ciclo || !registros || !Array.isArray(registros)) {
      return res.status(400).json({
        exito: false,
        mensaje: "Curso, ciclo y registros de estudiantes son obligatorios.",
      });
    }

    const fechaUsar = fecha || businessDate();
    const cursoTrim = curso.trim();
    const cicloTrim = ciclo.trim();

    let targetTareaId;

    db.transaction(() => {
      // Buscar si ya existe una tarea registrada para el mismo curso, ciclo y fecha
      const tareaExistente = db
        .prepare(
          `
        SELECT id FROM tareas 
        WHERE UPPER(curso) = UPPER(?) AND UPPER(ciclo) = UPPER(?) AND fecha = ?
      `,
        )
        .get(cursoTrim, cicloTrim, fechaUsar);

      if (tareaExistente) {
        targetTareaId = tareaExistente.id;
        db.prepare(`UPDATE tareas SET tipoEvaluacion = ? WHERE id = ?`).run(
          tipoEvaluacion || "vigesimal",
          targetTareaId,
        );
      } else {
        targetTareaId = `TAR-${randomUUID()}`;
        db.prepare(
          `
          INSERT INTO tareas (id, curso, ciclo, fecha, tipoEvaluacion)
          VALUES (?, ?, ?, ?, ?)
        `,
        ).run(
          targetTareaId,
          cursoTrim,
          cicloTrim,
          fechaUsar,
          tipoEvaluacion || "vigesimal",
        );
      }

      const deletePrevReg = db.prepare(`
        DELETE FROM registros_tarea WHERE tarea_id = ? AND UPPER(codigoEstudiante) = ?
      `);

      const insertReg = db.prepare(`
        INSERT INTO registros_tarea (tarea_id, codigoEstudiante, nombreEstudiante, nota, estado)
        VALUES (?, ?, ?, ?, ?)
      `);

      for (const r of registros) {
        const codeUpper = String(r.codigoEstudiante || "")
          .trim()
          .toUpperCase();
        const u = db
          .prepare("SELECT nombre, apellido, archived_at FROM usuarios WHERE codigo = ?")
          .get(codeUpper);
        if (u?.archived_at)
          throw new Error("El estudiante " + codeUpper + " está archivado.");
        const nombreEstudiante = u
          ? `${u.apellido}${u.apellido && u.nombre ? " " : ""}${u.nombre}`.trim()
          : `Alumno [${codeUpper}]`;

        deletePrevReg.run(targetTareaId, codeUpper);
        insertReg.run(
          targetTareaId,
          codeUpper,
          nombreEstudiante,
          r.nota !== undefined ? r.nota : null,
          r.estado || "EVALUADO",
        );
      }
    })();

    const tareaRegistrada = {
      id: targetTareaId,
      curso: cursoTrim,
      ciclo: cicloTrim,
      fecha: fechaUsar,
      tipoEvaluacion: tipoEvaluacion || "vigesimal",
      registros: db
        .prepare(
          "SELECT id, codigoEstudiante, nombreEstudiante, nota, estado FROM registros_tarea WHERE tarea_id = ?",
        )
        .all(targetTareaId),
    };

    res.json({
      exito: true,
      mensaje: "Registro de tareas guardado correctamente.",
      tarea: tareaRegistrada,
    });
  } catch (err) {
    console.error("Error al guardar tareas en SQLite:", err);
    res
      .status(err.status || 500)
      .json({
        exito: false,
        mensaje:
          err instanceof AppError ? err.message : "Error interno del servidor.",
      });
  }
});

// PDF nativo compartido con WhatsApp: texto seleccionable, tablas y paginación.
router.get("/reporte-estudiante/:codigo/pdf", async (req,res,next) => {
  try {
    const pdf = await require("../services/student-report-pdf.service").generate(req.params.codigo,req.query.week||"TODAS");
    res.set("Cache-Control","no-store")
      .type("application/pdf")
      .attachment("Ficha_INGEMAT_"+String(req.params.codigo).replace(/[^a-zA-Z0-9_-]/g,"")+".pdf")
      .send(pdf);
  } catch(error){ next(error); }
});
// 9. GET /api/evaluaciones/reporte-estudiante/:codigo - Reporte Consolidado del Alumno
router.get("/reporte-estudiante/:codigo", (req, res) => {
  try {
    const { codigo } = req.params;
    const codeUpper = String(codigo).trim().toUpperCase();

    const usuario = db
      .prepare(
        "SELECT u.*, p.version AS photo_version FROM usuarios u LEFT JOIN profile_photos p ON p.codigo = u.codigo WHERE u.codigo = ?",
      )
      .get(codeUpper);
    if (!usuario) {
      return res.status(404).json({
        exito: false,
        mensaje: `No se encontró ningún estudiante con el código '${codigo}'.`,
      });
    }

    const nombreEstudiante =
      `${usuario.apellido}${usuario.apellido && usuario.nombre ? " " : ""}${usuario.nombre}`.trim();

    // 1. Evaluaciones
    const evalRows = db
      .prepare(
        `
      SELECT e.id as evaluacionId, e.titulo, e.ciclo, e.fecha, e.tipo, e.numPreguntas,
             r.area, r.correctas, r.incorrectas, r.enBlanco, r.puntajeTotal, r.posicion,
             (SELECT COUNT(*) FROM respuestas_evaluacion re WHERE re.evaluacion_id = e.id) as totalParticipantes
      FROM respuestas_evaluacion r
      JOIN evaluaciones e ON r.evaluacion_id = e.id
      WHERE r.codigoEstudiante = ?
      ORDER BY e.creado_en DESC
    `,
      )
      .all(codeUpper);

    // 2. Tareas (Incluye todas las tareas registradas en el ciclo del alumno; si no tiene registro individual, figura como NO PRESENTÓ)
    const cicloEstudiante = String(usuario.ciclo || "")
      .trim()
      .toUpperCase();
    const tareaRows = db
      .prepare(
        `
      SELECT 
        t.id as tareaId, 
        t.curso, 
        t.ciclo, 
        t.fecha, 
        t.tipoEvaluacion, 
        r.nota, 
        CASE 
          WHEN r.id IS NOT NULL THEN COALESCE(r.estado, 'EVALUADO')
          ELSE 'NO PRESENTÓ'
        END as estado
      FROM tareas t
      LEFT JOIN registros_tarea r ON r.tarea_id = t.id AND UPPER(r.codigoEstudiante) = ?
      WHERE (UPPER(t.ciclo) = ? AND ? <> '') OR r.id IS NOT NULL
      GROUP BY t.id
      ORDER BY t.fecha DESC, t.creado_en DESC
    `,
      )
      .all(codeUpper, cicloEstudiante, cicloEstudiante);

    res.json({
      exito: true,
      estudiante: {
        codigo: usuario.codigo,
        nombre: nombreEstudiante,
        ciclo: usuario.ciclo || "N/A",
        turno: usuario.turno || "MAÑANA",
        rol: usuario.rol || "ESTUDIANTE",
        foto:
          !usuario.archived_at || req.session?.role === "admin"
            ? photoUrl(usuario.codigo, usuario.photo_version)
            : null,
      },
      historialEvaluaciones: evalRows,
      historialTareas: tareaRows,
    });
  } catch (err) {
    console.error("Error al obtener reporte de estudiante en SQLite:", err);
    res
      .status(err.status || 500)
      .json({
        exito: false,
        mensaje:
          err instanceof AppError ? err.message : "Error interno del servidor.",
      });
  }
});

// 11. DELETE /api/evaluaciones/tareas/:id - Eliminar Grupo de Tarea Completo
// Helper: Determinar Rango de Semana Sábado a Viernes
function getRangoSemanaSabadoVie(fechaStr) {
  let date;
  if (!fechaStr) {
    date = new Date();
  } else if (fechaStr.includes("_")) {
    const parts = fechaStr.split("_");
    return {
      start: parts[0],
      end: parts[1],
      key: fechaStr,
    };
  } else {
    const p = fechaStr.split("-");
    if (p.length === 3) {
      date = new Date(
        parseInt(p[0], 10),
        parseInt(p[1], 10) - 1,
        parseInt(p[2], 10),
      );
    } else {
      date = new Date();
    }
  }

  const day = date.getDay(); // 0: Dom, 1: Lun, ..., 6: Sab
  const diffToSabado = day === 6 ? 0 : day + 1;

  const sabado = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() - diffToSabado,
  );
  const viernes = new Date(
    sabado.getFullYear(),
    sabado.getMonth(),
    sabado.getDate() + 6,
  );

  const pad = (n) => String(n).padStart(2, "0");
  const formatISO = (d) =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  const start = formatISO(sabado);
  const end = formatISO(viernes);

  return {
    start,
    end,
    key: `${start}_${end}`,
  };
}

function formatSemanaLabel(startISO, endISO) {
  const p1 = (startISO || "").split("-");
  const p2 = (endISO || "").split("-");
  if (p1.length !== 3 || p2.length !== 3) return "Semana Sáb a Vie";
  return `Sáb ${p1[2]}/${p1[1]} al Vie ${p2[2]}/${p2[1]}/${p2[0]}`;
}

// Migración automática: Normalizar cualquier fecha diaria previa en la tabla tareas a rango semanal
try {
  const legacyTareas = db
    .prepare("SELECT id, fecha FROM tareas WHERE INSTR(fecha, '_') = 0")
    .all();
  if (legacyTareas && legacyTareas.length > 0) {
    const updateFecha = db.prepare("UPDATE tareas SET fecha = ? WHERE id = ?");
    legacyTareas.forEach((t) => {
      const rango = getRangoSemanaSabadoVie(t.fecha);
      updateFecha.run(rango.key, t.id);
    });
    console.log(
      `🔄 Se normalizaron ${legacyTareas.length} registros de tareas previas al formato semanal.`,
    );
  }
} catch (e) {
  // Ignorar si la tabla aún no existe
}

// 10. DELETE /api/evaluaciones/tareas/registro/:id - Eliminar un Registro Individual de Tarea
router.delete("/tareas/registro/:id", (req, res) => {
  try {
    const { id } = req.params;
    const reg = db
      .prepare("SELECT tarea_id FROM registros_tarea WHERE id = ?")
      .get(id);
    if (!reg) {
      return res
        .status(404)
        .json({ exito: false, mensaje: "Registro de tarea no encontrado." });
    }

    const tareaId = reg.tarea_id;
    db.prepare("DELETE FROM registros_tarea WHERE id = ?").run(id);

    // Si ya no quedan registros para esta tarea, limpiar la tarea padre
    const countRemaining = db
      .prepare(
        "SELECT COUNT(*) as count FROM registros_tarea WHERE tarea_id = ?",
      )
      .get(tareaId);
    if (countRemaining && countRemaining.count === 0) {
      db.prepare("DELETE FROM tareas WHERE id = ?").run(tareaId);
    }

    res.json({
      exito: true,
      mensaje: "Registro de tarea eliminado correctamente.",
    });
  } catch (err) {
    console.error("Error al eliminar registro de tarea:", err);
    res.status(500).json({ exito: false, mensaje: err.message });
  }
});

// 11. DELETE /api/evaluaciones/tareas/:id - Eliminar Grupo de Tarea Completo
router.delete("/tareas/:id", (req, res) => {
  try {
    const { id } = req.params;
    db.prepare("DELETE FROM tareas WHERE id = ?").run(id);
    res.json({
      exito: true,
      mensaje: "Tarea y sus registros eliminados correctamente.",
    });
  } catch (err) {
    console.error("Error al eliminar grupo de tarea:", err);
    res.status(500).json({ exito: false, mensaje: err.message });
  }
});

// 12. GET /api/evaluaciones/tareas/semanas - Listar Semanas Registradas por Ciclo
router.get("/tareas/semanas", (req, res) => {
  try {
    const { ciclo } = req.query;
    let query = "SELECT DISTINCT fecha FROM tareas";
    const params = [];
    if (ciclo && ciclo.trim()) {
      query += " WHERE UPPER(ciclo) = UPPER(?)";
      params.push(ciclo.trim());
    }
    query += " ORDER BY fecha DESC";

    const rows = db.prepare(query).all(...params);
    const semanasMap = new Map();

    rows.forEach((r) => {
      if (!r.fecha) return;
      const rango = getRangoSemanaSabadoVie(r.fecha);
      if (!semanasMap.has(rango.key)) {
        semanasMap.set(rango.key, {
          key: rango.key,
          start: rango.start,
          end: rango.end,
          label: `Semana: ${formatSemanaLabel(rango.start, rango.end)}`,
        });
      }
    });

    const semanas = Array.from(semanasMap.values());
    res.json({ exito: true, semanas });
  } catch (err) {
    console.error("Error al obtener semanas de tareas:", err);
    res.status(500).json({ exito: false, mensaje: err.message });
  }
});

// 13. GET /api/evaluaciones/tareas/excel-salon - Exportar Consolidado Semanal de Tareas por Salón
router.get("/tareas/excel-salon", async (req, res) => {
  try {
    const { ciclo, semana } = req.query;
    if (!ciclo || !ciclo.trim()) {
      return res
        .status(400)
        .send("Debe especificar un ciclo o salón para exportar.");
    }
    const cicloNorm = ciclo.trim();

    // Determinar rango de la semana a exportar (ciclo Sábado a Viernes)
    let semanaObj;
    if (semana && semana.trim()) {
      semanaObj = getRangoSemanaSabadoVie(semana.trim());
    } else {
      const ultimaTarea = db
        .prepare(
          "SELECT fecha FROM tareas WHERE UPPER(ciclo) = UPPER(?) ORDER BY fecha DESC LIMIT 1",
        )
        .get(cicloNorm);
      semanaObj = ultimaTarea
        ? getRangoSemanaSabadoVie(ultimaTarea.fecha)
        : getRangoSemanaSabadoVie();
    }

    // 1. Obtener todos los estudiantes del ciclo desde usuarios
    const estudiantes = db
      .prepare(
        `
      SELECT codigo, nombre, apellido, ciclo
      FROM usuarios
      WHERE UPPER(rol) = 'ESTUDIANTE' AND archived_at IS NULL AND UPPER(ciclo) = UPPER(?)
      ORDER BY apellido ASC, nombre ASC
    `,
      )
      .all(cicloNorm);

    // 2. Obtener cursos evaluados en esa semana para ese salón
    const columnasCursos = db
      .prepare(
        `
      SELECT 
        UPPER(t.curso) as cursoUpper,
        t.curso,
        COUNT(r.id) as totalRegistros
      FROM tareas t
      JOIN registros_tarea r ON t.id = r.tarea_id
      WHERE UPPER(t.ciclo) = UPPER(?) 
        AND (t.fecha = ? OR t.fecha BETWEEN ? AND ?)
      GROUP BY UPPER(t.curso)
      HAVING totalRegistros > 0
      ORDER BY t.curso ASC
    `,
      )
      .all(cicloNorm, semanaObj.key, semanaObj.start, semanaObj.end);

    // 3. Obtener todos los registros de tareas para este ciclo y semana
    const registrosRows = db
      .prepare(
        `
      SELECT UPPER(t.curso) as cursoUpper, r.codigoEstudiante, r.nota, r.estado
      FROM registros_tarea r
      JOIN tareas t ON r.tarea_id = t.id
      WHERE UPPER(t.ciclo) = UPPER(?)
        AND (t.fecha = ? OR t.fecha BETWEEN ? AND ?)
      ORDER BY r.id DESC
    `,
      )
      .all(cicloNorm, semanaObj.key, semanaObj.start, semanaObj.end);

    // Mapa de registros: `${cursoUpper}_${codigoEstudiante}` -> { nota, estado }
    const mapaRegistros = new Map();
    registrosRows.forEach((reg) => {
      const key = `${reg.cursoUpper}_${String(reg.codigoEstudiante).toUpperCase()}`;
      if (!mapaRegistros.has(key)) {
        mapaRegistros.set(key, reg);
      }
    });

    // Si algún alumno registrado en tareas no figura en la tabla usuarios con ese ciclo, incluirlo
    const codigosEstudiantesSet = new Set(
      estudiantes.map((e) => e.codigo.toUpperCase()),
    );
    registrosRows.forEach((reg) => {
      const cod = String(reg.codigoEstudiante).toUpperCase();
      if (!codigosEstudiantesSet.has(cod)) {
        const u = db
          .prepare(
            "SELECT codigo, nombre, apellido, ciclo FROM usuarios WHERE codigo = ?",
          )
          .get(cod);
        estudiantes.push({
          codigo: cod,
          nombre: u ? u.nombre : "",
          apellido: u ? u.apellido : `Alumno [${cod}]`,
          ciclo: cicloNorm,
        });
        codigosEstudiantesSet.add(cod);
      }
    });

    if (estudiantes.length === 0 && columnasCursos.length === 0) {
      return res
        .status(404)
        .send(
          `No se encontraron registros de tareas ni estudiantes para el ciclo "${cicloNorm}" en la semana seleccionada.`,
        );
    }

    const ExcelJS = require("exceljs");
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(
      `Tareas - ${cicloNorm.substring(0, 20)}`,
    );

    const totalCols = Math.max(3 + columnasCursos.length + 2, 5);
    const semanaLabel = formatSemanaLabel(semanaObj.start, semanaObj.end);

    // Fila 1: Título Institucional
    sheet.mergeCells(1, 1, 1, totalCols);
    const titleCell = sheet.getCell(1, 1);
    titleCell.value = `ACADEMIA INGEMAT - CONSOLIDADO SEMANAL DE TAREAS`;
    titleCell.font = {
      name: "Arial",
      size: 14,
      bold: true,
      color: { argb: "FFFFFFFF" },
    };
    titleCell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF102C50" },
    };
    titleCell.alignment = { horizontal: "center", vertical: "middle" };
    titleCell.border = { bottom: { style: "medium", color: { argb: "FFCE323B" } } };
    sheet.getRow(1).height = 32;

    // Fila 2: Subtítulo Informativo
    sheet.mergeCells(2, 1, 2, totalCols);
    const subtitleCell = sheet.getCell(2, 1);
    const todayStr = new Date().toLocaleDateString("es-PE", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
    subtitleCell.value = `Ciclo / Salón: ${cicloNorm.toUpperCase()} | Período: ${semanaLabel} | Total Estudiantes: ${estudiantes.length} | Cursos Evaluados: ${columnasCursos.length} | Fecha de Emisión: ${todayStr}`;
    subtitleCell.font = {
      name: "Arial",
      size: 10,
      italic: true,
      color: { argb: "FF475569" },
    };
    subtitleCell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFF1F5F9" },
    };
    subtitleCell.alignment = { horizontal: "center", vertical: "middle" };
    sheet.getRow(2).height = 22;

    sheet.addRow([]); // Fila 3 vacía

    // Fila 4: Cabeceras de cursos (limpias, sin fechas individuales debajo de cada curso)
    const headers = ["N°", "CÓDIGO", "ESTUDIANTE"];
    columnasCursos.forEach((col) => {
      headers.push(col.curso.toUpperCase());
    });
    headers.push("ENTREGADAS", "NO PRESENTÓ (NP)");

    const headerRow = sheet.addRow(headers);
    headerRow.height = 28;
    headerRow.eachCell((cell) => {
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF1E293B" },
      };
      cell.font = {
        name: "Arial",
        size: 10,
        bold: true,
        color: { argb: "FFFFFFFF" },
      };
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.border = {
        top: { style: "thin", color: { argb: "FF94A3B8" } },
        bottom: { style: "medium", color: { argb: "FF64748B" } },
        left: { style: "thin", color: { argb: "FF94A3B8" } },
        right: { style: "thin", color: { argb: "FF94A3B8" } },
      };
    });

    // Filas de Alumnos
    estudiantes.forEach((est, idx) => {
      const nombreCompleto =
        `${est.apellido || ""}${est.apellido && est.nombre ? " " : ""}${est.nombre || ""}`.trim() ||
        `Alumno [${est.codigo}]`;
      const rowData = [idx + 1, est.codigo, nombreCompleto];

      let countEntregadas = 0;
      let countNP = 0;

      columnasCursos.forEach((col) => {
        const key = `${col.cursoUpper}_${est.codigo.toUpperCase()}`;
        const reg = mapaRegistros.get(key);

        if (reg) {
          if (reg.nota !== null && reg.nota !== undefined) {
            rowData.push(Number(reg.nota));
            countEntregadas++;
          } else if (reg.estado === "NO PRESENTÓ") {
            rowData.push("NP");
            countNP++;
          } else {
            rowData.push(reg.estado || "PRESENTÓ");
            countEntregadas++;
          }
        } else {
          // A los que no hubo registro, mostrar NP (no presentó)
          rowData.push("NP");
          countNP++;
        }
      });

      rowData.push(countEntregadas, countNP);

      const studentRow = sheet.addRow(rowData);
      studentRow.height = 22;
      const isEven = idx % 2 === 0;
      const bg = isEven ? "FFFFFFFF" : "FFF8FAFC";

      studentRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        const isNP = cell.value === "NP";
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: isNP ? "FFFEE2E2" : bg },
        };
        cell.font = {
          name: "Arial",
          size: 9.5,
          bold: colNumber <= 2 || isNP || colNumber > 3 + columnasCursos.length,
          color: {
            argb: isNP ? "FF991B1B" : colNumber === 3 ? "FF0F172A" : "FF334155",
          },
        };
        cell.alignment = {
          horizontal: colNumber === 3 ? "left" : "center",
          vertical: "middle",
        };
        cell.border = {
          top: { style: "thin", color: { argb: "FFE2E8F0" } },
          bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
          left: { style: "thin", color: { argb: "FFE2E8F0" } },
          right: { style: "thin", color: { argb: "FFE2E8F0" } },
        };
      });
    });

    // Ajuste de anchos de columna
    sheet.getColumn(1).width = 6; // N°
    sheet.getColumn(2).width = 14; // CÓDIGO
    sheet.getColumn(3).width = 34; // ESTUDIANTE
    columnasCursos.forEach((col, i) => {
      sheet.getColumn(4 + i).width = Math.max(col.curso.length + 4, 15);
    });
    sheet.getColumn(4 + columnasCursos.length).width = 16; // ENTREGADAS
    sheet.getColumn(5 + columnasCursos.length).width = 18; // NO PRESENTÓ (NP)

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    const fileSemanaTag = `${semanaObj.start}_${semanaObj.end}`.replace(
      /[^a-zA-Z0-9]/g,
      "_",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Consolidado_Tareas_${cicloNorm.replace(/[^a-zA-Z0-9]/g, "_")}_${fileSemanaTag}.xlsx"`,
    );

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error("Error al exportar Excel de tareas de salón en SQLite:", err);
    res
      .status(500)
      .send("Error interno al generar el archivo Excel de tareas.");
  }
});

module.exports = router;
