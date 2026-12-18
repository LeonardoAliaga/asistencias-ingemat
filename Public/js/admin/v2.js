import { previewScans } from "./scan-preview.js";
import { mountScanner } from "./scanner.js";
import { mountKeyEditor } from "./key-editor.js";
import { mountManualStudentSearch } from "./manual-student-search.js";
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const state = {
  exams: [],
  students: [],
  templates: [],
  guides: [],
  selected: null,
  editor: null,
  batch: null,
  tab: "exams",
  role: "",
  timezone: "America/Lima",
  areas: [],
  sections: [],
  poll: null,
  manualLoadToken: 0,
};
const today = () => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: state.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts()
      .map((p) => [p.type, p.value]),
  );
  return `${p.year}-${p.month}-${p.day}`;
};
const stamp = (value) =>
  new Intl.DateTimeFormat("es-PE", {
    timeZone: state.timezone,
    dateStyle: "short",
    timeStyle: "short",
  }).format(
    new Date(
      String(value).includes("T")
        ? value
        : String(value).replace(" ", "T") + "Z",
    ),
  );
const json = (body, method = "POST") => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
async function api(url, options) {
  const response = await fetch(url, options);
  let value;
  try {
    value = await response.json();
  } catch {
    throw new Error("El servidor no devolvió una respuesta válida.");
  }
  if (!response.ok) {
    const error = new Error(
      value.mensaje || `No se pudo completar (${response.status}).`,
    );
    error.status = response.status;
    throw error;
  }
  return value;
}
function message(text, error = false) {
  const el = $("v2-message");
  el.hidden = false;
  el.classList.toggle("error", error);
  el.textContent = text;
  el.scrollIntoView({ block: "nearest", behavior: "smooth" });
}
function bind(id, event, fn) {
  $(id)?.addEventListener(event, async (e) => {
    if (event === "submit") e.preventDefault();
    const button =
      event === "submit"
        ? e.submitter || e.target.querySelector("button[type=submit]")
        : e.currentTarget;
    try {
      if (button?.tagName === "BUTTON") button.disabled = true;
      await fn(e);
    } catch (error) {
      message(error.message, true);
    } finally {
      if (button?.tagName === "BUTTON") button.disabled = false;
      if (id === "v2-exam-editor") updateWizardFeedback();
    }
  });
}
function table(headers, rows) {
  if (!rows.length)
    return '<div class="v2-empty">Todavía no hay registros para esta selección.</div>';
  return `<div class="v2-table-scroll" tabindex="0" role="region" aria-label="Tabla de registros"><table class="v2-table"><thead><tr>${headers.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
const statuses = {
  borrador: "Borrador",
  listo: "Listo",
  publicado: "Publicado",
  legacy: "Histórico",
  queued: "En cola",
  processing: "Procesando",
  review: "Revisar",
  ready: "Listo",
  committed: "Importado",
  failed: "Fallido",
  pending: "Pendiente",
  retry: "Reintento",
  sending: "Enviando",
  accepted: "Aceptado por proveedor",
  sent: "Enviado",
  delivered: "Entregado",
  read: "Leído",
  unknown: "Por comprobar",
  cancelled: "Cancelado",
};
function badge(value) {
  return `<span class="v2-badge ${["listo", "publicado", "ready", "committed", "delivered", "read"].includes(value) ? "good" : ["review", "retry", "unknown", "queued"].includes(value) ? "warn" : ["failed"].includes(value) ? "bad" : ""}">${esc(statuses[value] || value)}</span>`;
}
function showDialog(title, html) {
  $("v2-dialog-title").textContent = title;
  $("v2-dialog-body").innerHTML = html;
  $("v2-dialog").showModal();
}
function expose() {
  window.ingematAdmin?.activateV2(state.tab);
}
async function tab(name) {
  if (state.tab !== name) $("v2-message").hidden = true;
  state.tab = name;
  expose();
  for (const el of document.querySelectorAll("[data-v2-panel]"))
    el.hidden = el.dataset.v2Panel !== name;
  for (const b of document.querySelectorAll("[data-v2-tab]"))
    b.setAttribute("aria-selected", String(b.dataset.v2Tab === name));

  if (name === "imports") {
    await loadBatches();
    await state.scanner?.refresh();
  }
  if (name === "attendance") await loadAttendance();
  if (name === "notifications") await loadNotifications();
  if (name === "settings") await loadSettings();
  if (name === "guide") renderGuides();
}
async function loadCycles() {
  const oldExamCycle = $("v2-exam-editor").elements.ciclo.value;
  const oldAttendanceCycle = $("v2-attendance-cycle").value;
  const cycles = await api("/api/ciclos"),
    list = cycles.ciclos || cycles;
  const opts = list
    .map(
      (c) =>
        `<option value="${esc(typeof c === "string" ? c : c.nombre)}">${esc(typeof c === "string" ? c : c.nombre)}</option>`,
    )
    .join("");
  $("v2-exam-editor").elements.ciclo.innerHTML =
    '<option value="">Selecciona un ciclo</option><option value="*">Todos los ciclos</option>' +
    opts;
  $("v2-attendance-cycle").innerHTML =
    '<option value="">Todos los ciclos</option>' + opts;
  if (
    [...$("v2-exam-editor").elements.ciclo.options].some(
      (o) => o.value === oldExamCycle,
    )
  )
    $("v2-exam-editor").elements.ciclo.value = oldExamCycle;
  if (
    [...$("v2-attendance-cycle").options].some(
      (o) => o.value === oldAttendanceCycle,
    )
  )
    $("v2-attendance-cycle").value = oldAttendanceCycle;
}
async function loadStudents() {
  state.students = await api("/api/v2/students");
}
async function loadExams(selected) {
  const importSelection = $("v2-import-exam").value;
  state.exams = await api("/api/v2/exams");
  const options =
    '<option value="">Selecciona una evaluación</option>' +
    state.exams
      .map(
        (e) =>
          `<option value="${esc(e.id)}">${esc(e.titulo)} · ${esc(e.ciclo || "Todos los ciclos")} · ${esc(statuses[e.estado] || e.estado)}</option>`,
      )
      .join("");
  $("v2-exam-select").innerHTML = options;
  $("v2-import-exam").innerHTML =
    '<option value="">Selecciona un examen listo</option>' +
    state.exams
      .filter((e) => e.definition && ["listo", "publicado"].includes(e.estado))
      .map((e) => `<option value="${esc(e.id)}">${esc(e.titulo)}</option>`)
      .join("");
  if ([...$("v2-import-exam").options].some((o) => o.value === importSelection))
    $("v2-import-exam").value = importSelection;
  void state.scanner?.refresh();
  if (selected) {
    $("v2-exam-select").value = selected;
    await selectExam(selected);
  }
  await loadTemplates();
}
async function loadTemplates() {
  const previous = $("v2-preset").value;
  state.templates = await api("/api/v2/templates");
  const saved = state.templates.filter((t) => !t.builtIn);
  $("v2-preset").innerHTML =
    `<optgroup label="Preestablecidas">${state.templates
      .filter((t) => t.builtIn)
      .map((t) => `<option value="${esc(t.presetId)}">${esc(t.name)}</option>`)
      .join(
        "",
      )}<option value="100">Base de 100 preguntas</option><option value="120">Base de 120 preguntas</option><option value="areas">Base por áreas · configurar cursos</option></optgroup>` +
    (saved.length
      ? '<optgroup label="Mis plantillas">' +
        saved
          .map(
            (t) =>
              `<option value="saved:${esc(t.id)}">${esc(t.name)}${t.fixedStructure ? " · estructura fija" : ""}</option>`,
          )
          .join("") +
        "</optgroup>"
      : "") +
    '<option value="custom">Personalizado · empezar desde cero</option>';
  if ([...$("v2-preset").options].some((o) => o.value === previous))
    $("v2-preset").value = previous;
}

function matchingBuiltIn(definition) {
  const isGeneralPreset =
    definition.areas?.length === 1 &&
    definition.areas[0].code === "GENERAL" &&
    definition.sections?.length === 1 &&
    definition.sections[0].name === "General";
  const attitude = definition.sections?.[0]?.scoring;
  if (
    !isGeneralPreset &&
    (Number(attitude?.wrong ?? definition.scoring?.wrong ?? 1.125) !== 0 ||
      Number(attitude?.blank ?? definition.scoring?.blank ?? 0) !== 0)
  )
    return false;
  const outline = (d) => ({
    total: d.totalQuestions,
    scoring: d.scoring,
    areas: d.areas.map((a) => [a.code, a.name, a.requiredQuestions]),
    sections: d.sections.map((c) => ({
      name: c.name,
      scoring: c.scoring,
      questions: Array.isArray(c.questions) ? c.questions : expand(c.questions),
      rules: d.areas.map((a) => {
        const r = c.rules[a.code],
          questions = Array.isArray(r.questions)
            ? r.questions
            : expand(r.questions);
        return [
          a.code,
          questions,
          r.selection || "fixed",
          r.quota ?? questions.length,
        ];
      }),
    })),
  });
  try {
    const current = JSON.stringify(outline(definition));
    return state.templates.find(
      (template) =>
        template.builtIn &&
        current === JSON.stringify(outline(template.definition)),
    )?.presetId;
  } catch {
    return false;
  }
}

function wizardSteps() {
  return state.fixedPreset ? [0, 2, 3] : [0, 1, 2, 3];
}
function syncWizardMode() {
  const steps = wizardSteps();
  document
    .querySelector(".wizard-steps")
    .classList.toggle("is-fixed", !!state.fixedPreset);
  for (const button of document.querySelectorAll("[data-wizard-step]")) {
    const index = steps.indexOf(Number(button.dataset.wizardStep));
    button.hidden = index < 0;
    if (index >= 0)
      button.querySelector(".wizard-number").textContent = index + 1;
  }
  $("v2-fixed-preset").hidden = !state.fixedPreset;
  const fixedTemplate = state.templates.find(
    (t) => t.id === state.fixedTemplateId,
  );
  const selectedBuiltIn = state.templates.find(
    (t) => t.builtIn && t.presetId === state.currentPreset,
  );
  const isGeneralBuiltIn =
    selectedBuiltIn?.definition?.areas?.length === 1 &&
    selectedBuiltIn.definition.areas[0].code === "GENERAL" &&
    selectedBuiltIn.definition.sections?.length === 1 &&
    selectedBuiltIn.definition.sections[0].name === "General";
  $("v2-fixed-preset").querySelector("strong").textContent = fixedTemplate
    ? `${fixedTemplate.name}: áreas y cursos fijos`
    : isGeneralBuiltIn
      ? `${selectedBuiltIn.name}: sin áreas ni cursos`
      : "Simulacro tipo UNMSM: configuración establecida";
  $("v2-preset-source").textContent = fixedTemplate
    ? "Esta plantilla conserva la cantidad de preguntas, cursos, áreas, puntajes y versiones. Continuar te lleva directamente a Claves. Las respuestas se completan para cada examen."
    : isGeneralBuiltIn
      ? `Plantilla general de ${selectedBuiltIn.definition.totalQuestions} preguntas. No hay que configurar áreas ni cursos; continúa directamente a Claves y completa las respuestas.`
      : "120 preguntas, 19 cursos y áreas A–E establecidos; 100 evaluables por área. Continuar te lleva a Claves. Las actitudinales solo suman por acierto.";
  $("v2-template-fixed").checked = !!state.fixedPreset;
  for (const name of ["correct", "wrong", "blank"])
    $("v2-exam-editor").elements[name].readOnly = !!fixedTemplate;
  $("v2-forms").readOnly = !!fixedTemplate;
  $("wizard-scoring-help").textContent = state.fixedPreset
    ? fixedTemplate
      ? "Puntajes conservados de la plantilla fija."
      : isGeneralBuiltIn
        ? "Plantilla general: 20 puntos por correcta, 1.125 de descuento por incorrecta y 0 por blanco."
        : "Valores generales. Las actitudinales mantienen 0 por error o blanco."
    : "Valores generales del examen; puedes ajustar cada curso en Cursos y áreas.";
  $("v2-exam-editor").elements.total.readOnly = !!state.fixedPreset;
}

function moveWizard(direction) {
  const steps = wizardSteps(),
    index = steps.indexOf(wizardStep);
  showWizardStep(
    steps[Math.max(0, Math.min(steps.length - 1, index + direction))],
    direction > 0,
  );
}

function manualEligibleStudents() {
  const exam = state.selected;
  if (!exam?.definition) return [];
  return state.students.filter(
    (student) =>
      exam.eligibleStudentCodes?.includes(student.codigo) ??
      (!exam.ciclo || student.ciclo.toUpperCase() === exam.ciclo.toUpperCase()),
  );
}
async function selectExam(id) {
  const summary = state.exams.find((e) => e.id === id);
  state.selected = summary
    ? {
        ...(await api(`/api/v2/exams/${encodeURIComponent(id)}`)),
        participants: summary.participants,
      }
    : null;
  const e = state.selected;
  $("v2-exam-actions").hidden = !e;
  $("v2-exam-workspace").hidden = !e?.definition;
  $("v2-exam-editor").hidden = true;
  $("v2-exam-editor").closest(".v2-panel").classList.remove("is-editing");
  state.manualLoadToken++;
  $("v2-manual-existing").hidden = true;
  $("v2-manual-existing").textContent = "";
  $("v2-manual-answers").value = "";
  state.manualAnswerEditor?.reset();
  $("v2-manual-replace").checked = false;
  $("v2-manual-reason").value = "";
  $("v2-manual-reason").required = false;
  if (!e) {
    $("v2-exam-summary").textContent = "Selecciona un examen o crea uno nuevo.";
    return;
  }
  $("v2-exam-summary").innerHTML =
    `${badge(e.estado)} <strong>${esc(e.titulo)}</strong> · ${esc(e.fecha)} · ${e.definition?.totalQuestions || e.totalPreguntasCuadernillo || e.numPreguntas} preguntas impresas · ${e.participants} evaluados · ${esc(e.ciclo || "Todos los ciclos")} · revisión ${e.revision}${e.estado === "legacy" ? "<p>Sus notas históricas se conservan. Crea un examen v2 para utilizar cursos y lectura por lotes.</p>" : ""}`;
  const canWrite = ["admin", "corrector"].includes(state.role);
  $("v2-edit").hidden = e.estado !== "borrador" || !canWrite;
  $("v2-enable-all-cycles").hidden =
    !canWrite ||
    !e.definition ||
    !e.ciclo ||
    e.participants > 0 ||
    !["listo", "publicado"].includes(e.estado);
  $("v2-ready").hidden = e.estado !== "borrador" || !canWrite;
  $("v2-revise").hidden =
    !["listo", "publicado"].includes(e.estado) || !e.definition || !canWrite;
  const keysPDF = $("v2-answer-key-pdf");
  keysPDF.hidden = !e.definition || !["listo", "publicado"].includes(e.estado);
  keysPDF.href = `/api/v2/exams/${encodeURIComponent(e.id)}/answer-key.pdf`;
  const canNotify =
    ["listo", "publicado"].includes(e.estado) && state.role === "admin";
  $("v2-share-results-group").hidden = !canNotify;
  $("v2-archive").hidden = !canWrite;
  $("v2-delete-permanent").hidden = state.role !== "admin";
  if (!e.definition) return;
  const students = manualEligibleStudents();
  const options = students
    .map(
      (u) =>
        `<option value="${esc(u.codigo)}">${esc(u.apellido)} ${esc(u.nombre)} · ${esc(u.codigo)}</option>`,
    )
    .join("");
  $("v2-sheet-student").innerHTML =
    `<option value="">${e.ciclo ? "Todo el ciclo" : "Todos los estudiantes"}</option>` +
    options;
  state.manualStudentSearch?.reset();
  const areaOptions = e.definition.areas
    .map(
      (a) =>
        `<option value="${esc(a.code)}">${esc(a.code)} · ${esc(a.name)} (${a.requiredQuestions})</option>`,
    )
    .join("");
  $("v2-manual-area").innerHTML = areaOptions;
  const generalExam =
    e.definition.areas.length === 1 && e.definition.areas[0].code === "GENERAL";
  const manualAreaLabel = $("v2-manual-area").closest("label");
  const resultAreaLabel = $("v2-result-area").closest("label");
  if (manualAreaLabel) manualAreaLabel.hidden = generalExam;
  if (resultAreaLabel) resultAreaLabel.hidden = generalExam;
  $("v2-result-cycle").value = "";
  $("v2-result-area").innerHTML =
    '<option value="">Todas las áreas</option>' + areaOptions;
  const forms = Object.keys(e.definition.forms)
    .map((f) => `<option value="${esc(f)}">Versión ${esc(f)}</option>`)
    .join("");
  $("v2-sheet-form").innerHTML = forms;
  $("v2-manual-form").innerHTML = forms;
  $("v2-ranking-excel").href =
    `/api/evaluaciones/${encodeURIComponent(e.id)}/excel`;
  $("v2-manual").hidden = !canWrite;
  $("v2-manual-tab").hidden = !canWrite;
  $("v2-scan-open").hidden = !canWrite;
  $("v2-replace-reason").hidden = true;
  void state.printGuidance?.();
  await loadResults();
}
function expand(text) {
  const result = [];
  for (const token of String(text || "")
    .split(/[,;\s]+/)
    .filter(Boolean)) {
    const m = token.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) throw new Error(`Rango inválido: ${token}`);
    const a = Number(m[1]),
      b = Number(m[2] || m[1]);
    if (a < 1 || b < a || b > 200)
      throw new Error(`Rango fuera del cuadernillo: ${token}`);
    for (let q = a; q <= b; q++) result.push(q);
  }
  return result;
}
function compact(numbers) {
  if (!numbers?.length) return "";
  const a = [...numbers],
    out = [];
  let start = a[0],
    prev = a[0];
  for (let i = 1; i <= a.length; i++) {
    if (a[i] === prev + 1) {
      prev = a[i];
      continue;
    }
    out.push(start === prev ? String(start) : `${start}-${prev}`);
    start = prev = a[i];
  }
  return out.join(",");
}
function keyValues(text) {
  const result = {};
  const raw = String(text || "").trim();
  if (!raw) return result;
  if (/^\d+\s*[,;:]/.test(raw)) {
    for (const line of raw.split(/\r?\n/).filter(Boolean)) {
      const m = line.trim().match(/^(\d+)\s*[,;:]\s*(.*)$/);
      if (!m) throw new Error(`Línea inválida: ${line}`);
      if (result[m[1]] !== undefined)
        throw new Error(`La pregunta ${m[1]} está repetida.`);
      result[m[1]] = m[2].trim();
    }
  } else {
    raw.split(/[\s,;]+/).forEach((v, i) => (result[i + 1] = v));
  }
  return result;
}
function manualAnswerDefinition() {
  const definition = state.selected?.definition;
  if (!definition)
    return {
      totalQuestions: 1,
      sections: [{ name: "Preguntas", questions: [1] }],
    };
  const order =
    definition.forms[$("v2-manual-form").value] ||
    Array.from({ length: definition.totalQuestions }, (_, i) => i + 1);
  return {
    totalQuestions: definition.totalQuestions,
    sections: definition.sections
      .map((section) => {
        const originals = new Set(section.questions);
        return {
          name: section.name,
          questions: order.flatMap((question, i) =>
            originals.has(question) ? [i + 1] : [],
          ),
        };
      })
      .filter((section) => section.questions.length),
  };
}
function answerValues(text) {
  return Object.fromEntries(
    Object.entries(keyValues(text)).map(([n, v]) => {
      const options =
        v === "-"
          ? []
          : v
              .toUpperCase()
              .split(/[\/\s]+/)
              .filter(Boolean);
      return [
        n,
        {
          status:
            options.length > 1
              ? "multiple"
              : options.length
                ? "single"
                : "blank",
          options,
        },
      ];
    }),
  );
}
function questionSet(text, total) {
  const values = expand(text);
  if (values.some((q) => q > total))
    throw new Error(
      "Las excepciones deben indicar preguntas dentro del cuadernillo.",
    );
  return new Set(values);
}
function optionScoreValues(text, total) {
  const scores = {};
  for (const line of text.split(/\r?\n/).filter((l) => l.trim())) {
    const values = line.split(",").map((v) => v.trim()),
      q = Number(values[0]);
    if (
      values.length !== 6 ||
      !Number.isInteger(q) ||
      q < 1 ||
      q > total ||
      scores[q] ||
      values.slice(1).some((v) => !v || !Number.isFinite(Number(v)))
    )
      throw new Error(
        "Los puntajes por alternativa requieren una pregunta válida sin repetir y cinco valores: número,A,B,C,D,E.",
      );
    scores[q] = Object.fromEntries(
      ["A", "B", "C", "D", "E"].map((o, i) => [o, Number(values[i + 1])]),
    );
  }
  return scores;
}
function optionScoreText(keys) {
  return Object.entries(keys)
    .filter(([, k]) => k.optionScores)
    .map(([q, k]) =>
      [q, ...["A", "B", "C", "D", "E"].map((o) => k.optionScores[o])].join(","),
    )
    .join("\n");
}
function collectEditor({ structureOnly = false } = {}) {
  const form = $("v2-exam-editor"),
    total = Number(form.elements.total.value);
  const areas = [...$("v2-areas").querySelectorAll(".v2-area-row")].map(
    (row) => ({
      code: row.querySelector("[data-area-code]").value.trim().toUpperCase(),
      name: row.querySelector("[data-area-name]").value.trim(),
      requiredQuestions: Number(row.querySelector("[data-area-total]").value),
    }),
  );
  const sections = [
    ...$("v2-sections").querySelectorAll(".v2-section-editor"),
  ].map((el, i) => {
    const questions = expand(el.querySelector("[data-course-range]").value),
      rules = {};
    for (const a of areas) {
      const r = [...el.querySelectorAll("[data-rule-area]")].find(
        (x) => x.dataset.ruleArea === a.code,
      );
      if (!r)
        throw new Error(
          "Aplica los cambios de áreas antes de guardar los cursos.",
        );
      const qs =
          areas.length === 1 &&
          r.querySelector("[data-rule-selection]").value === "fixed"
            ? questions
            : expand(r.querySelector("[data-rule-questions]").value),
        selection = r.querySelector("[data-rule-selection]").value;
      rules[a.code] = {
        questions: qs,
        selection,
        quota:
          selection === "fixed"
            ? qs.length
            : Number(r.querySelector("[data-rule-quota]").value),
      };
    }
    return {
      id: `curso-${i + 1}`,
      name: el.querySelector("[data-course-name]").value,
      questions,
      rules,
      scoring: {
        correct: Number(el.querySelector("[data-course-correct]").value),
        wrong: Number(el.querySelector("[data-course-wrong]").value),
        blank: Number(el.querySelector("[data-course-blank]").value),
      },
    };
  });
  const payload = {
    titulo: form.elements.titulo.value,
    ciclo: form.elements.ciclo.value,
    allCycles: form.elements.ciclo.value === "*",
    fecha: form.elements.fecha.value,
    ...(state.fixedTemplateId ? { templateId: state.fixedTemplateId } : {}),
    definition: {
      totalQuestions: total,
      areas,
      sections,
      keys: {},
      scoring: {
        correct: Number(form.elements.correct.value),
        wrong: Number(form.elements.wrong.value),
        blank: Number(form.elements.blank.value),
      },
      forms: {},
    },
  };
  if (structureOnly) return payload;
  const values = keyValues($("v2-keys").value),
    noPenalty = questionSet($("v2-no-penalty").value, total),
    annulled = questionSet($("v2-void").value, total);
  const keys = {};
  for (let q = 1; q <= total; q++)
    keys[q] = {
      answers: (values[q] || "").toUpperCase().split("/").filter(Boolean),
      noPenalty: noPenalty.has(q),
      voidPolicy: annulled.has(q) ? $("v2-void-policy").value : null,
    };
  for (const [q, scores] of Object.entries(
    optionScoreValues($("v2-option-scores").value, total),
  ))
    keys[q].optionScores = scores;
  const forms = {};
  for (const line of $("v2-forms")
    .value.split(/\r?\n/)
    .filter((l) => l.trim())) {
    const index = line.indexOf(":");
    if (index < 1)
      throw new Error("Las versiones deben tener el formato A:1-100.");
    forms[line.slice(0, index).trim().toUpperCase()] = expand(
      line.slice(index + 1),
    );
  }
  payload.definition.keys = keys;
  payload.definition.forms = forms;
  return payload;
}
function captureAreas() {
  state.areas = [...$("v2-areas").querySelectorAll(".v2-area-row")].map(
    (row) => ({
      code: row.querySelector("[data-area-code]").value.trim().toUpperCase(),
      name: row.querySelector("[data-area-name]").value,
      requiredQuestions: Number(row.querySelector("[data-area-total]").value),
    }),
  );
}
function captureSections() {
  const elements = [...$("v2-sections").querySelectorAll(".v2-section-editor")];
  if (!elements.length) return;
  // Keep incomplete ranges as text when adding/removing another course.
  const safeRange = (value) => {
    try {
      return expand(value);
    } catch {
      return [];
    }
  };
  state.sections = elements.map((el) => {
    const text = el.querySelector("[data-course-range]").value;
    return {
      name: el.querySelector("[data-course-name]").value,
      questions: safeRange(text),
      _range: text,
      scoring: Object.fromEntries(
        ["correct", "wrong", "blank"].map((key) => [
          key,
          Number(el.querySelector(`[data-course-${key}]`).value),
        ]),
      ),
      rules: Object.fromEntries(
        [...el.querySelectorAll("[data-rule-area]")].map((row) => {
          const selection = row.querySelector("[data-rule-selection]").value;
          const range =
            state.areas.length === 1 && selection === "fixed"
              ? text
              : row.querySelector("[data-rule-questions]").value;
          const questions = safeRange(range);
          return [
            row.dataset.ruleArea,
            {
              questions,
              _range: range,
              selection,
              quota:
                selection === "fixed"
                  ? questions.length
                  : Number(row.querySelector("[data-rule-quota]").value),
            },
          ];
        }),
      ),
    };
  });
}

function renderAreas() {
  $("wizard-areas").querySelector("summary").textContent =
    `Áreas y cantidad evaluable · ${state.areas.length} perfil${state.areas.length === 1 ? "" : "es"}`;
  const area = $("v2-areas");
  area.innerHTML =
    state.areas
      .map(
        (a, i) =>
          `<div class="v2-area-row"><label>Código<input data-area-code value="${esc(a.code)}" maxlength="20" required></label><label>Nombre del perfil<input data-area-name value="${esc(a.name)}" maxlength="100" required></label><label>Preguntas evaluables<input data-area-total type="number" min="1" max="200" value="${a.requiredQuestions}" required></label><button type="button" class="v2-link" data-remove-area="${i}" ${state.areas.length === 1 ? "disabled" : ""}>Quitar</button></div>`,
      )
      .join("") +
    '<button type="button" class="v2-button secondary" id="v2-apply-areas">Aplicar perfiles a los cursos</button>';
  area.querySelectorAll("[data-remove-area]").forEach(
    (b) =>
      (b.onclick = () => {
        captureSections();
        captureAreas();
        state.areas.splice(Number(b.dataset.removeArea), 1);
        state.definitionDirty = true;
        renderAreas();
        renderSections();
      }),
  );
  $("v2-apply-areas").onclick = () => {
    state.definitionDirty = true;
    try {
      captureSections();
      captureAreas();
      if (
        state.areas.some((a) => !a.code) ||
        new Set(state.areas.map((a) => a.code)).size !== state.areas.length
      )
        throw new Error("Usa códigos de área únicos.");
      renderSections();
      message("Perfiles aplicados. Revisa los números y cupos de cada curso.");
    } catch (e) {
      message(e.message, true);
    }
  };
}
function renderSections() {
  const form = $("v2-exam-editor"),
    total = Number(form.elements.total.value);
  $("v2-sections").innerHTML = state.sections
    .map((course, i) => {
      const rules = state.areas
        .map((a) => {
          const rule = course.rules?.[a.code] || {
            questions: state.areas.length === 1 ? course.questions : [],
            selection: "fixed",
            quota: 0,
          };
          return `<div class="v2-form-grid v2-rule" data-rule-area="${esc(a.code)}" ${state.areas.length > 1 && a !== state.areas[0] ? "hidden" : ""}><label>Área ${esc(a.code)} · preguntas<input data-rule-questions value="${esc(rule._range ?? compact(rule.questions))}" placeholder="Ej.: 1-10,15"></label><label>Modo<select data-rule-selection><option value="fixed" ${rule.selection === "fixed" ? "selected" : ""}>Preguntas fijas</option><option value="choose" ${rule.selection === "choose" ? "selected" : ""}>Elegir un cupo</option></select></label><label>Cupo<input data-rule-quota type="number" min="0" max="${total}" value="${rule.quota ?? rule.questions?.length ?? 0}"></label></div>`;
        })
        .join("");
      return `<details class="v2-section-editor" ${state.sections.length === 1 || state.expandedCourse === i ? "open" : ""}><summary><span class="course-number">${i + 1}</span><span class="course-caption"><strong>${esc(course.name || "Nuevo curso")}</strong><small>${esc(compact(course.questions)) || "Completa la distribución"}</small></span><i class="bi bi-chevron-down" aria-hidden="true"></i></summary><div class="course-fields"><div class="v2-form-grid"><label>Nombre del curso<input data-course-name value="${esc(course.name)}" maxlength="100" required placeholder="Ej.: Aritmética"></label><label>Preguntas del curso<input data-course-range value="${esc(course._range ?? compact(course.questions))}" required placeholder="Ej.: 1-20"></label></div>${state.areas.length === 1 ? `<details><summary>Selección de preguntas para este perfil</summary>${rules}<p class="v2-help">En preguntas fijas se utiliza el rango del curso. Elige un cupo si el alumno debe responder solo una parte.</p></details>` : `<div class="stack"><label>Configurar área de postulación<select data-course-area>${state.areas.map((a) => `<option value="${esc(a.code)}">${esc(a.code)} · ${esc(a.name)}</option>`).join("")}</select></label><p class="v2-help">Configura un perfil a la vez. El resumen comprueba las cantidades de todas las áreas.</p>${rules}</div>`}<details><summary>Puntajes especiales para este curso</summary><div class="course-scoring">${["correct", "wrong", "blank"].map((key, j) => `<label>${["Correcta", "Penalización", "Blanco"][j]}<input data-course-${key} type="number" step=".001" ${key === "wrong" ? 'min="0"' : ""} value="${course.scoring?.[key] ?? Number(form.elements[key].value)}"></label>`).join("")}</div></details><button type="button" class="v2-link" data-remove-section="${i}">Quitar este curso</button></div></details>`;
    })
    .join("");
  for (const picker of $("v2-sections").querySelectorAll("[data-course-area]"))
    picker.onchange = () => {
      for (const rule of picker
        .closest(".v2-section-editor")
        .querySelectorAll("[data-rule-area]"))
        rule.hidden = rule.dataset.ruleArea !== picker.value;
    };
  for (const row of $("v2-sections").querySelectorAll("[data-rule-area]")) {
    const select = row.querySelector("[data-rule-selection]"),
      quota = row.querySelector("[data-rule-quota]");
    const updateRule = () => {
      row.classList.toggle("is-fixed", select.value === "fixed");
      quota.disabled = select.value === "fixed";
      quota.closest("label").hidden = select.value === "fixed";
      row.querySelector("[data-rule-questions]").closest("label").hidden =
        state.areas.length === 1 && select.value === "fixed";
    };
    updateRule();
    select.onchange = () => {
      updateRule();
      updateWizardFeedback();
    };
  }
  for (const button of $("v2-sections").querySelectorAll(
    "[data-remove-section]",
  ))
    button.onclick = () => {
      captureSections();
      state.sections.splice(Number(button.dataset.removeSection), 1);
      state.definitionDirty = true;
      renderSections();
    };
  if ($("v2-wizard-review")) updateWizardFeedback();
}
function setEditor(def, id = null) {
  state.editor = id;
  state.fixedTemplateId = id
    ? state.exams.find((e) => e.id === id)?.template_id || null
    : null;
  state.definitionDirty = false;
  $("v2-template-feedback").textContent = "";
  $("v2-preset-source").hidden = true;
  const f = $("v2-exam-editor");
  f.hidden = false;
  f.closest(".v2-panel").classList.add("is-editing");
  f.elements.total.value = def.totalQuestions;
  f.elements.correct.value = def.scoring?.correct ?? 20;
  f.elements.wrong.value = def.scoring?.wrong ?? 1.125;
  f.elements.blank.value = def.scoring?.blank ?? 0;
  state.defaultScoring = Object.fromEntries(
    ["correct", "wrong", "blank"].map((key) => [
      key,
      Number(f.elements[key].value),
    ]),
  );
  state.areas = structuredClone(def.areas);
  state.sections = structuredClone(def.sections);
  renderAreas();
  renderSections();
  $("v2-keys").value = Object.entries(def.keys || {})
    .filter(([, k]) => (typeof k === "string" ? k : k.answers?.length))
    .map(([n, k]) => `${n},${typeof k === "string" ? k : k.answers.join("/")}`)
    .join("\n");
  $("v2-no-penalty").value = compact(
    Object.keys(def.keys || {})
      .filter((q) => def.keys[q].noPenalty)
      .map(Number),
  );
  $("v2-void").value = compact(
    Object.keys(def.keys || {})
      .filter((q) => def.keys[q].voidPolicy)
      .map(Number),
  );
  $("v2-void-policy").value =
    Object.values(def.keys || {}).find((k) => k.voidPolicy)?.voidPolicy ||
    "credit";
  $("v2-option-scores").value = Object.entries(def.keys || {})
    .filter(([, k]) => k.optionScores)
    .map(([n, k]) =>
      [n, ...["A", "B", "C", "D", "E"].map((o) => k.optionScores[o])].join(","),
    )
    .join("\n");
  $("wizard-areas").open = false;
  $("v2-forms").value = Object.entries(def.forms || {})
    .map(([n, m]) => `${n}:${compact(m)}`)
    .join("\n");
  state.expandedCourse = null;
  state.lastTotal = def.totalQuestions;
  state.currentPreset =
    def.areas.length > 1
      ? "areas"
      : def.sections.length > 1
        ? "custom"
        : [100, 120].includes(def.totalQuestions)
          ? String(def.totalQuestions)
          : "custom";
  const builtIn = matchingBuiltIn(def);
  state.fixedPreset = !!state.fixedTemplateId || !!builtIn;
  if (state.fixedPreset)
    state.currentPreset = state.fixedTemplateId
      ? `saved:${state.fixedTemplateId}`
      : builtIn;
  $("v2-preset").value = state.currentPreset;
  $("v2-preset-source").hidden = !state.fixedPreset;
  syncWizardMode();
  $("v2-format-confirm").hidden = true;
  state.keyEditor?.reset();
  showWizardStep(0, false);
}
function preset(value) {
  const editorId = state.editor;
  const selectedTemplate = state.templates.find((t) =>
    t.builtIn ? t.presetId === value : `saved:${t.id}` === value,
  );
  if (selectedTemplate) {
    const definition = structuredClone(selectedTemplate.definition);
    if (selectedTemplate.fixedStructure) {
      definition.keys = Object.fromEntries(
        Object.entries(definition.keys || {}).map(([q, key]) => [
          q,
          { answers: [], noPenalty: !!key.noPenalty },
        ]),
      );
    }
    setEditor(definition, editorId);
    state.fixedTemplateId = selectedTemplate.fixedStructure
      ? selectedTemplate.id
      : null;
    state.fixedPreset = !!state.fixedTemplateId || selectedTemplate.builtIn;
    state.currentPreset = value;
    syncWizardMode();
    $("v2-preset").value = value;
    $("v2-preset-source").hidden = !state.fixedPreset;
    return;
  }
  if (["repaso-unmsm", "unmsm-126"].includes(value)) {
    message(
      "No se pudo cargar la plantilla. Recarga la página para intentarlo de nuevo.",
      true,
    );
    return;
  }
  const total =
      value === "custom"
        ? ""
        : value === "areas"
          ? 120
          : value === "120"
            ? 120
            : 100,
    areas =
      value === "areas"
        ? ["A", "B", "C", "D", "E"].map((code) => ({
            code,
            name: `Área ${code}`,
            requiredQuestions: 100,
          }))
        : [
            {
              code: "GENERAL",
              name: "General",
              requiredQuestions: Number(total),
            },
          ];
  setEditor(
    {
      totalQuestions: total,
      areas,
      sections:
        value === "custom"
          ? []
          : [
              {
                name: "General",
                questions: Array.from({ length: total }, (_, i) => i + 1),
                rules: Object.fromEntries(
                  areas.map((a) => [
                    a.code,
                    {
                      questions:
                        value === "areas"
                          ? []
                          : Array.from({ length: total }, (_, i) => i + 1),
                      selection: "fixed",
                      quota: value === "areas" ? 0 : total,
                    },
                  ]),
                ),
              },
            ],
      scoring: { correct: 20, wrong: 1.125, blank: 0 },
      keys: {},
      forms: {},
    },
    editorId,
  );
  $("v2-preset").value = value;
  state.currentPreset = value;
  if (value === "areas")
    message(
      "Define los cursos y las preguntas de cada área. No hay una distribución oficial precargada.",
    );
}
async function loadResults() {
  const e = state.selected;
  if (!e?.definition) return;
  const request = (state.resultsRequest = (state.resultsRequest || 0) + 1);
  const data = await api(`/api/v2/exams/${e.id}/results`);
  if (request !== state.resultsRequest || state.selected?.id !== e.id) return;
  const cycleSelect = $("v2-result-cycle");
  const cycles = [
    ...new Set(data.rows.map((r) => r.ciclo).filter(Boolean)),
  ].sort((a, b) => a.localeCompare(b, "es"));
  const cycle = cycles.includes(cycleSelect.value) ? cycleSelect.value : "";
  cycleSelect.replaceChildren(
    new Option("Todos los ciclos", ""),
    ...cycles.map((name) => new Option(name, name)),
  );
  cycleSelect.value = cycle;
  const generalExam =
    e.definition.areas?.length === 1 &&
    e.definition.areas[0].code === "GENERAL";
  const area = generalExam ? "" : $("v2-result-area").value;
  const areaFilter = $("v2-result-area").closest("label");
  if (areaFilter) areaFilter.hidden = generalExam;
  const rows = data.rows.filter(
    (r) => (!area || r.area === area) && (!cycle || r.ciclo === cycle),
  );
  let last,
    rank = 0;
  $("v2-results").innerHTML = table(
    [
      "Puesto",
      "Estudiante",
      "Ciclo",
      ...(generalExam ? [] : ["Área"]),
      "Correctas / errores / blancos",
      "Puntaje",
      "Detalle",
      ...(state.role === "admin" ? ["Acciones"] : []),
    ],
    rows.map((r, i) => {
      if (r.puntajeTotal !== last) rank = i + 1;
      last = r.puntajeTotal;
      return [
        String(rank),
        `<strong>${esc(r.nombreEstudiante)}</strong><br>${esc(r.codigoEstudiante)}`,
        esc(r.ciclo || "Sin ciclo"),
        ...(generalExam ? [] : [esc(r.area)]),
        `${r.correctas} / ${r.incorrectas} / ${r.enBlanco}${r.detail.anuladas ? ` · ${r.detail.anuladas} anuladas` : ""}`,
        `<strong>${r.puntajeTotal}</strong>`,
        `<button class="v2-link" data-result="${esc(r.codigoEstudiante)}">${generalExam ? "Detalle e historial" : "Cursos e historial"}</button>`,
        ...(state.role === "admin"
          ? [
              `<button type="button" class="v2-link v2-attendance-delete" data-delete-grade="${esc(r.codigoEstudiante)}" aria-label="Eliminar resultado de ${esc(r.nombreEstudiante)} (${esc(r.codigoEstudiante)})" title="Eliminar calificación y su historial"><i class="bi bi-trash3" aria-hidden="true"></i></button>`,
            ]
          : []),
      ];
    }),
  );
  $("v2-results")
    .querySelectorAll("[data-result]")
    .forEach(
      (b) =>
        (b.onclick = async () => {
          try {
            const row = data.rows.find(
                (r) => r.codigoEstudiante === b.dataset.result,
              ),
              history = await api(
                `/api/v2/exams/${e.id}/history/${encodeURIComponent(row.codigoEstudiante)}`,
              );
            const courseBreakdown = (row.detail.courses || []).length
              ? table(
                  ["Curso", "Correctas", "Errores", "Blancos", "Puntaje"],
                  row.detail.courses.map((c) => [
                    esc(c.name),
                    String(c.correctas),
                    String(c.incorrectas),
                    String(c.enBlanco),
                    String(c.puntaje),
                  ]),
                )
              : '<p class="v2-help">Examen general: no se han definido cursos ni áreas.</p>';
            showDialog(
              `Resultado · ${row.nombreEstudiante}`,
              `${courseBreakdown}<p>Revisión ${row.revision} · motor ${esc(row.detail.engineVersion || "anterior")} · origen ${esc(row.detail.source || "histórico")}</p><h4>Correcciones previas</h4>${table(
                ["Fecha", "Operador", "Motivo"],
                history.map((h) => [
                  esc(stamp(h.created_at)),
                  esc(h.actor),
                  esc(h.reason),
                ]),
              )}`,
            );
          } catch (err) {
            message(err.message, true);
          }
        }),
    );
  $("v2-results")
    .querySelectorAll("[data-delete-grade]")
    .forEach((button) => {
      button.onclick = async () => {
        const code = button.dataset.deleteGrade;
        const row = data.rows.find((r) => r.codigoEstudiante === code);
        if (!row || !state.selected || state.selected.id !== e.id) return;
        if (
          !confirm(
            `¿Eliminar la calificación de ${row.nombreEstudiante} (${code}) en "${e.titulo}"?\n\nSe borrarán sus respuestas y el historial de correcciones de este examen. Los demás alumnos conservarán sus notas. Esta acción no se puede deshacer.`,
          )
        )
          return;
        button.disabled = true;
        try {
          await api(
            `/api/v2/exams/${encodeURIComponent(e.id)}/student/${encodeURIComponent(code)}/grade`,
            { method: "DELETE" },
          );
          await loadExams(e.id);
          message(
            `Calificación de ${row.nombreEstudiante} eliminada. Ranking recalculado.`,
          );
        } catch (error) {
          message(error.message, true);
          button.disabled = false;
        }
      };
    });
  const query = new URLSearchParams();
  if (area) query.set("area", area);
  if (cycle) query.set("cycle", cycle);
  $("v2-ranking-excel").href =
    `/api/evaluaciones/${encodeURIComponent(e.id)}/excel?${query}`;
}
async function loadBatches() {
  const batches = await api("/api/v2/imports");
  const signature = JSON.stringify([
    batches,
    state.exams.map((e) => [e.id, e.titulo]),
  ]);
  if (state.batchHistorySignature === signature) {
    if (state.batch) await openBatch(state.batch.id);
    return;
  }
  state.batchHistorySignature = signature;
  const previous = $("v2-batch-select")?.value || state.batch?.id;
  const selected = batches.some((b) => b.id === previous)
    ? previous
    : batches[0]?.id;
  $("v2-batches").innerHTML = batches.length
    ? `<div class="v2-toolbar batch-history-picker"><label>Lote guardado (${batches.length})<select id="v2-batch-select">${batches.map((b) => `<option value="${esc(b.id)}" ${b.id === selected ? "selected" : ""}>${esc(stamp(b.created_at))} · ${esc(b.exam_titles || state.exams.find((e) => e.id === b.evaluation_id)?.titulo || "Exámenes identificados por QR")} · ${esc(statuses[b.status] || b.status)}</option>`).join("")}</select></label><button class="v2-button secondary" id="v2-open-batch" data-batch="${esc(selected)}" type="button">Abrir lote</button></div>`
    : '<p class="v2-help">No hay lotes recientes en tu lista.</p>';
  $("v2-clear-batches").disabled = !batches.some((b) =>
    ["committed", "failed"].includes(b.status),
  );
  bind("v2-batch-select", "change", () => {
    $("v2-open-batch").dataset.batch = $("v2-batch-select").value;
  });
  bind("v2-open-batch", "click", () => openBatch($("v2-batch-select").value));
  if (state.batch) await openBatch(state.batch.id);
}
function scannedStudentLabel(page) {
  const student = page.identifiedStudent;
  if (student)
    return `<strong>${esc(student.name)}</strong><br><span>Código: ${esc(student.code)}${student.cycle ? ` · ${esc(student.cycle)}` : ""}</span>`;
  const code =
    (page.identificationOverride || page.identification)?.code ||
    page.codigoEstudiante;
  return code
    ? `${esc(code)}<br><small>Identificación pendiente</small>`
    : "Sin identificar";
}
function scannedStudentNotice(page) {
  const student = page.identifiedStudent;
  return student
    ? `<p class="v2-notice"><strong>Estudiante identificado</strong><br>${scannedStudentLabel(page)}</p>`
    : `<p class="v2-notice warning"><strong>Estudiante sin identificar</strong><br>${scannedStudentLabel(page)}. Comprueba el código y el padrón del examen.</p>`;
}
async function openBatch(id) {
  const request = (state.batchRequest = (state.batchRequest || 0) + 1);
  const b = await api(`/api/v2/imports/${id}`);
  if (request !== state.batchRequest) return;
  state.batch = b;
  const el = $("v2-batch-detail");
  const signature = JSON.stringify(b);
  // Preserve the replacement checkbox while polling an unchanged batch.
  if (state.batchSignature === signature && !el.hidden) return;
  state.batchSignature = signature;
  el.hidden = false;
  el.innerHTML = `<div class="v2-card-title"><h3>Lote · ${esc(b.source.toUpperCase())}</h3>${badge(b.status)}</div>${b.error ? `<p class="v2-notice warning">${esc(b.error)}</p>` : ""}${["queued", "processing"].includes(b.status) ? "<p>Procesando en segundo plano. Esta vista se actualiza automáticamente.</p>" : ""}${
    b.result.pages
      ? table(
          ["Página", "Examen", "Estudiante", "Marcas", "Incidencia", "Acción"],
          b.result.pages.map((p, i) => [
            `${i + 1} · ${esc(p.file)}${p.sourcePage ? ` · hoja ${p.sourcePage}` : ""}`,
            esc(
              p.examTitle ||
                state.exams.find((e) => e.id === b.evaluation_id)?.titulo ||
                "Sin identificar",
            ),
            scannedStudentLabel(p),
            Object.values(p.responses || {}).filter(
              (r) => r.status === "single",
            ).length + " únicas",
            p.excluded
              ? "Excluida"
              : esc(
                  p.error ||
                    p.warning ||
                    Object.values(p.responses || {}).filter((r) =>
                      ["multiple", "uncertain"].includes(r.status),
                    ).length + " marcas para revisar",
                ),
            b.status === "committed"
              ? "Importada"
              : `<button class="v2-link" data-review="${i}">${p.error ? "Excluir" : "Revisar"}</button>`,
          ]),
        )
      : ""
  }<h4>Previsualización de calificaciones</h4>${table(
    ["Examen", "Estudiante", "Área", "Versión", "Evaluables", "Puntaje"],
    (b.result.rows || []).map((r) => [
      esc(
        r.examTitle ||
          state.exams.find((e) => e.id === b.evaluation_id)?.titulo ||
          "",
      ),
      scannedStudentLabel(r),
      esc(r.area),
      esc(r.form),
      String(r.preview.totalEvaluables),
      String(r.preview.puntajeTotal),
    ]),
  )}${["ready", "review"].includes(b.status) ? '<button id="v2-batch-refresh-keys" class="v2-button secondary">Volver a validar el lote</button>' : ""}${b.status === "ready" ? '<label class="v2-checkbox"><input id="v2-batch-replace" type="checkbox"> Corregir calificaciones que ya existan</label><button id="v2-batch-commit" class="v2-button">Confirmar importación del lote</button>' : ""}`;
  el.querySelectorAll("[data-review]").forEach(
    (button) =>
      (button.onclick = () => reviewPage(Number(button.dataset.review))),
  );
  bind("v2-batch-refresh-keys", "click", async () => {
    await api(`/api/v2/imports/${b.id}/refresh`, json({}));
    await openBatch(b.id);
    message("Previsualización recalculada con las claves vigentes.");
  });
  bind("v2-batch-commit", "click", async () => {
    const r = await api(
      `/api/v2/imports/${b.id}/commit`,
      json({
        reviewVersion: b.result.reviewVersion,
        allowReplace: $("v2-batch-replace").checked,
      }),
    );
    message(`${r.results.length} calificaciones importadas.`);
    await loadBatches();
    await loadExams(state.selected?.id);
  });
}
function codeColumnPreview(identification) {
  if (identification?.columns?.length !== 8) return "";
  const labels = {
    single: "Leído",
    blank: "Sin marca",
    uncertain: "Revisar",
    multiple: "Varias marcas",
  };
  return `<p class="v2-help">Lectura original del código, de izquierda a derecha. Comprueba las columnas con ? contra la cartilla.</p><ol class="identity-columns" aria-label="Lectura de las ocho columnas del código">${identification.columns
    .map((column, index) => {
      const single =
        column.status === "single" && /^[0-9]$/.test(column.options?.[0] || "");
      const digit = single ? column.options[0] : "?";
      const label = labels[column.status] || "Revisar";
      return `<li class="${single ? "" : "needs-review"}" aria-label="Columna ${index + 1}: ${esc(single ? digit : label)}"><span>Col. ${index + 1}</span><strong>${esc(digit)}</strong><small>${esc(label)}</small></li>`;
    })
    .join("")}</ol>`;
}
function areaReadingPreview(identification) {
  const reading = identification?.areaReading;
  // Older batches and exams with one fixed profile have no marked-area reading.
  if (!reading) return "";
  const single = reading.status === "single" && reading.options?.length === 1;
  const labels = {
    blank: "Sin marca",
    uncertain: "Revisar marca tenue o incompleta",
    multiple: "Varias marcas",
  };
  const label = single
    ? reading.options[0]
    : labels[reading.status] || "Revisar";
  return `<p class="${single ? "v2-help" : "v2-notice warning"}" data-area-reading>Lectura original del área: ${esc(label)}.${single ? "" : " Coteja la cartilla y selecciona el área correcta."}</p>`;
}
function reviewPage(index) {
  const b = state.batch,
    p = b.result.pages[index];
  const identity = p.identificationOverride || p.identification;
  const areas = p.examAreas || [];
  const generalExam = areas.length === 1 && areas[0].code === "GENERAL";
  const area = identity?.area || (areas.length === 1 ? areas[0].code : "");
  const issue =
    p.error ||
    (identity && !areas.length
      ? "No se encontraron las áreas del examen de esta cartilla. Vuelve a abrir el lote."
      : "");
  const reviewTitle = `Revisar cartilla · ${p.identifiedStudent?.name || p.codigoEstudiante || "sin identificar"}`;
  showDialog(
    reviewTitle,
    `<div class="v2-scan-review"><div>${p.imageUrl ? `<a href="${esc(p.imageUrl)}" target="_blank" rel="noopener"><img src="${esc(p.imageUrl)}" alt="Cartilla escaneada; abrir para ampliar"></a>` : "<p>Imagen de la cartilla no disponible.</p>"}</div><form id="v2-review-form">${
      issue
        ? `<p class="v2-notice warning">${esc(issue)}</p>`
        : `<div id="v2-review-student">${scannedStudentNotice(p)}</div>${
            identity
              ? `<p class="v2-help">${generalExam ? "Comprueba el código del estudiante contra la cartilla." : "Comprueba el código y el área contra la cartilla."}</p>${codeColumnPreview(p.identification)}${generalExam ? "" : areaReadingPreview(p.identification) + `<label>Área marcada<select id="v2-review-area" required><option value="">Selecciona un área</option>${areas
                  .map(
                    (a) =>
                      `<option value="${esc(a.code)}"${a.code === area ? " selected" : ""}>${esc(a.name ? `${a.code} · ${a.name}` : a.code)}</option>`,
                  )
                  .join("")}</select></label>`}<label>Código de 8 dígitos<input id="v2-review-code" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" required value="${esc(identity.code)}"></label>`
              : ""
          }<div class="v2-question-grid">${Object.entries(p.responses)
            .map(
              ([q, r]) =>
                `<label class="${["multiple", "uncertain"].includes(r.status) ? "doubt" : ""}">Pregunta ${q}<select data-review-question="${q}"><option value="?" ${r.status === "uncertain" ? "selected" : ""}>Revisar</option><option value="-" ${r.status === "blank" ? "selected" : ""}>Blanco</option>${["A", "B", "C", "D", "E"].map((o) => `<option value="${o}" ${r.status === "single" && r.options[0] === o ? "selected" : ""}>${o}</option>`).join("")}${r.status === "multiple" ? '<option value="MULTIPLE" selected>Marca doble</option>' : ""}</select></label>`,
            )
            .join("")}</div>`
    }${issue ? "" : '<button class="v2-button" type="submit">Confirmar revisión</button>'}<button class="v2-button danger" type="button" id="v2-review-exclude">Excluir esta página</button></form></div>`,
  );
  bind("v2-review-code", "input", () => {
    const original = identity.code || "";
    $("v2-dialog-title").textContent =
      $("v2-review-code").value === original
        ? reviewTitle
        : "Revisar cartilla · código en revisión";
    $("v2-review-student").innerHTML =
      $("v2-review-code").value === original
        ? scannedStudentNotice(p)
        : '<p class="v2-help">El nuevo código se verificará al confirmar la revisión.</p>';
  });
  const save = async (exclude) => {
    const responses = {};
    if (!exclude)
      for (const input of document.querySelectorAll("[data-review-question]")) {
        const q = input.dataset.reviewQuestion,
          v = input.value;
        if (v === "?") throw new Error(`Revisa la pregunta ${q}.`);
        responses[q] =
          v === "MULTIPLE"
            ? { status: "multiple", options: p.responses[q].options }
            : v === "-"
              ? { status: "blank", options: [] }
              : { status: "single", options: [v] };
      }
    await api(
      `/api/v2/imports/${b.id}/pages/${index}`,
      json(
        {
          reviewVersion: b.result.reviewVersion,
          responses,
          exclude,
          ...(!exclude && identity
            ? {
                identification: {
                  code: $("v2-review-code").value,
                  area: generalExam ? "GENERAL" : $("v2-review-area").value,
                },
              }
            : {}),
        },
        "PATCH",
      ),
    );
    $("v2-dialog").close();
    await openBatch(b.id);
  };
  bind("v2-review-form", "submit", () => save(false));
  bind("v2-review-exclude", "click", () => save(true));
}
function attendanceQuery() {
  return new URLSearchParams({
    date: $("v2-attendance-date").value || today(),
    ciclo: $("v2-attendance-cycle").value,
    turno: $("v2-attendance-shift").value,
  }).toString();
}
async function copyAttendanceImage() {
  const query = attendanceQuery();
  const imagePromise = fetch(`/api/v2/attendance/image?${query}`).then(
    async (response) => {
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(
          error.mensaje || "No se pudo generar la imagen de asistencia.",
        );
      }
      return response.blob();
    },
  );
  // Start writing during the click gesture. ClipboardItem resolves the PNG when
  // the server finishes, including browsers that require transient activation.
  let writing;
  if (
    window.isSecureContext &&
    navigator.clipboard?.write &&
    window.ClipboardItem
  ) {
    try {
      writing = navigator.clipboard.write([
        new ClipboardItem({ "image/png": imagePromise }),
      ]);
    } catch (error) {
      writing = Promise.reject(error);
    }
  }
  const [imageResult, copyResult] = await Promise.allSettled([
    imagePromise,
    writing || Promise.resolve(false),
  ]);
  if (imageResult.status === "rejected") throw imageResult.reason;
  if (writing && copyResult.status === "fulfilled") {
    message(
      "Imagen de asistencia copiada al portapapeles. Ya puedes pegarla con Ctrl+V.",
    );
    return;
  }
  const url = URL.createObjectURL(imageResult.value),
    link = document.createElement("a");
  link.href = url;
  link.download = `Asistencia_${new URLSearchParams(query).get("date")}.png`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  message(
    "Se descargó el PNG porque el navegador no permitió copiar la imagen al portapapeles.",
  );
}
const attendanceLabels = {
  puntual: "🟩 Puntual",
  tolerancia: "🟧 Tolerancia",
  tarde: "🟥 Tarde",
  falta: "⬜ Falta",
  tardanza_justificada: "🟨 Tardanza justificada",
  falta_justificada: "🟨 Falta justificada",
  registrado: "🟦 Registrado",
};
function attendanceStatusCell(row, editable) {
  const label = attendanceLabels[row.status] || row.status;
  if (!editable || row.shift_snapshot === "docente") return esc(label);
  const options = Object.entries(attendanceLabels)
    .filter(([status]) => status !== "registrado")
    .map(([status, text]) => `<option value="${status}" ${status === row.status ? "selected" : ""}>${text}</option>`);
  return `<select data-attendance-status="${esc(row.id)}" aria-label="Estado de ${esc(row.name_snapshot)}">${options.join("")}</select>`;
}
async function loadAttendance() {
  const query = attendanceQuery(),
    version = (state.attendanceVersion || 0) + 1;
  state.attendanceVersion = version;
  const data = await api(`/api/v2/attendance?${query}`);
  if (version !== state.attendanceVersion) return;
  const editable = ["admin", "recepcion"].includes(state.role);
  $("v2-attendance").innerHTML = table(
    ["Código", "Persona", "Ciclo / turno", "Hora", "Estado", "Acciones"],
    data.rows.map((r) => [
      esc(r.student_code),
      `${r.foto ? `<img loading="lazy" class="person-photo" src="${esc(r.foto)}" alt="">` : ""}${esc(r.name_snapshot)}`,
      `${esc(r.cycle_snapshot)} / ${esc(r.shift_snapshot)}`,
      `${esc(r.arrival_time || "—")} ${editable ? `<button type="button" class="v2-link" data-attendance-time="${esc(r.id)}" aria-label="Editar hora de ingreso de ${esc(r.name_snapshot)}" title="Editar hora de ingreso"><i class="bi bi-pencil" aria-hidden="true"></i></button>` : ""}`,
      attendanceStatusCell(r, editable),
      editable
        ? `<div class="v2-attendance-actions">${["tarde", "falta"].includes(r.status) ? `<button type="button" class="v2-link" data-justify="${esc(r.id)}">Justificar</button>` : ""}<button type="button" class="v2-link v2-attendance-delete" data-delete-attendance="${esc(r.id)}" aria-label="Eliminar asistencia de ${esc(r.name_snapshot)} (${esc(r.student_code)})" title="Eliminar registro de asistencia"><i class="bi bi-trash3" aria-hidden="true"></i></button></div>`
        : "",
    ]),
  );
  $("v2-attendance-export").href = `/api/v2/attendance/excel?${query}`;
  const shareButton = $("v2-attendance-whatsapp"),
    groupHint = $("v2-attendance-group-hint");
  const canShare = ["admin", "recepcion"].includes(state.role);
  shareButton.hidden = !canShare;
  shareButton.disabled = true;
  groupHint.textContent = canShare
    ? "Selecciona un ciclo para enviar su reporte al grupo de WhatsApp configurado."
    : "";
  for (const button of $("v2-attendance").querySelectorAll(
    "[data-delete-attendance]",
  ))
    button.onclick = async () => {
      const row = data.rows.find(
        (r) => r.id === button.dataset.deleteAttendance,
      );
      if (
        !row ||
        !confirm(
          `¿Eliminar la asistencia de ${row.name_snapshot} (${row.student_code}) del ${row.business_date} a las ${row.arrival_time || "—"}?\n\nEl registro se quitará de los reportes. Los avisos de WhatsApp ya enviados no se pueden retirar.`,
        )
      )
        return;
      button.disabled = true;
      try {
        await api(`/api/v2/attendance/${encodeURIComponent(row.id)}`, {
          method: "DELETE",
        });
        await loadAttendance();
        message("Registro de asistencia eliminado.");
      } catch (error) {
        message(error.message, true);
      } finally {
        button.disabled = false;
      }
    };
  const list = $("v2-attendance");
  async function save(control, id, endpoint, options) {
    control.disabled = true;
    try {
      await api(`/api/v2/attendance/${encodeURIComponent(id)}${endpoint}`, options);
      await loadAttendance();
    } catch (error) {
      if (control.tagName === "SELECT")
        control.value = data.rows.find(row => row.id === id).status;
      message(error.message, true);
    } finally {
      control.disabled = false;
    }
  }
  for (const select of list.querySelectorAll("[data-attendance-status]"))
    select.onchange = () => save(select, select.dataset.attendanceStatus, "", json({ status: select.value }, "PATCH"));
  for (const button of list.querySelectorAll("[data-justify]"))
    button.onclick = () => save(button, button.dataset.justify, "/justify", json({}));
  for (const button of list.querySelectorAll("[data-attendance-time]")) {
    button.onclick = () => {
      const row = data.rows.find(r => r.id === button.dataset.attendanceTime);
      showDialog(`Hora de ingreso de ${row.name_snapshot}`,
        `<form id="v2-time-form"><label>Hora de ingreso<input id="v2-arrival-time" type="time" value="${esc(row.arrival_time || "")}" required></label><button class="v2-button" type="submit">Guardar hora</button></form>`);
      bind("v2-time-form", "submit", async () => {
        await api(`/api/v2/attendance/${encodeURIComponent(row.id)}`, json({arrival_time: $("v2-arrival-time").value}, "PATCH"));
        $("v2-dialog").close();
        await loadAttendance();
        message("Hora y estado actualizados.");
      });
    };
  }
  const cycle = $("v2-attendance-cycle").value;
  if (canShare && cycle) {
    try {
      const { target } = await api(
        `/api/v2/whatsapp/attendance-target?cycle=${encodeURIComponent(cycle)}`,
      );
      if (version !== state.attendanceVersion) return;
      shareButton.disabled = !target || !data.rows.length;
      groupHint.textContent = target
        ? `Destino: ${target.subject}. Se enviará la fecha y turno seleccionados.`
        : "Este ciclo no tiene grupo. Configúralo en Comunicación → Grupos de reportes por ciclo.";
    } catch {
      groupHint.textContent =
        "No se pudo consultar el grupo del ciclo. Vuelve a consultar la asistencia.";
    }
  }
}
async function loadNotifications() {
  const ui = await state.notificationsUI;
  if (ui) await ui.load();
}
async function loadSettings() {
  const [accounts, audit] = await Promise.all([
    api("/api/v2/accounts"),
    api("/api/v2/audit"),
  ]);
  $("v2-accounts").innerHTML = table(
    ["Usuario", "Rol", "Estado", "Acción"],
    accounts.map((a) => [
      esc(a.username),
      esc(a.role),
      a.active ? "Activa" : "Desactivada",
      a.username === state.username
        ? "Tu cuenta"
        : `<button class="v2-link" data-account="${a.id}" data-active="${a.active}">${a.active ? "Desactivar" : "Activar"}</button>`,
    ]),
  );
  $("v2-audit").innerHTML = table(
    ["Fecha", "Operador", "Acción", "Entidad"],
    audit.map((a) => [
      esc(stamp(a.created_at)),
      esc(a.actor),
      esc(a.action),
      `${esc(a.entity)} · ${esc(a.entity_id)}`,
    ]),
  );
  $("v2-accounts")
    .querySelectorAll("[data-account]")
    .forEach(
      (b) =>
        (b.onclick = async () => {
          try {
            await api(
              `/api/v2/accounts/${b.dataset.account}`,
              json({ active: b.dataset.active !== "1" }, "PATCH"),
            );
            await loadSettings();
            message("Estado de cuenta actualizado.");
          } catch (e) {
            message(e.message, true);
          }
        }),
    );
}
function renderGuides() {
  const q = $("v2-guide-search").value.toLowerCase(),
    category = $("v2-guide-category").value;
  const results = state.guides.filter(
    (a) =>
      (!category || a.category === category) &&
      `${a.title} ${a.summary} ${a.steps.map((s) => s.title + " " + s.text).join(" ")}`
        .toLowerCase()
        .includes(q),
  );
  $("v2-guide-count").textContent =
    `${results.length} ${results.length === 1 ? "tutorial" : "tutoriales"}`;
  $("v2-guide-list").innerHTML =
    results
      .map(
        (a) =>
          `<article class="v2-guide-card"><span class="v2-eyebrow">${esc(a.category)}</span><h4>${esc(a.title)}</h4><p>${esc(a.summary)}</p><button class="v2-link" data-guide="${esc(a.id)}">Abrir tutorial · ${a.steps.length} pasos →</button></article>`,
      )
      .join("") ||
    '<div class="v2-empty">No hay tutoriales con esa búsqueda. Prueba otra palabra.</div>';
}
function openGuide(id) {
  const a = state.guides.find((a) => a.id === id);
  if (!a) return;
  showDialog(
    a.title,
    `<article class="v2-tutorial"><p class="v2-eyebrow">${esc(a.category)}</p><p>${esc(a.summary)}</p><ol>${a.steps.map((s) => `<li><strong>${esc(s.title)}</strong><p>${esc(s.text)}</p></li>`).join("")}</ol>${a.tips?.length ? `<div class="v2-notice warning">${a.tips.map(esc).join("<br>")}</div>` : ""}</article>`,
  );
}
let wizardStep = 0;
function revealField(field) {
  const pane = field.closest("[data-wizard-pane]");
  if (pane) showWizardStep(Number(pane.dataset.wizardPane), false);
  for (
    let parent = field.parentElement;
    parent && parent !== pane;
    parent = parent.parentElement
  )
    if (parent.tagName === "DETAILS") parent.open = true;
  field.focus();
  field.reportValidity();
}
function showWizardStep(next, validate = true) {
  next = Math.max(0, Math.min(3, next));
  if (state.fixedPreset && next === 1) next = wizardStep > 1 ? 0 : 2;
  if (validate && next > wizardStep) {
    for (const pane of document.querySelectorAll("[data-wizard-pane]")) {
      if (
        Number(pane.dataset.wizardPane) >= next ||
        (state.fixedPreset && pane.dataset.wizardPane === "1")
      )
        continue;
      for (const field of pane.querySelectorAll("input,select,textarea")) {
        if (!field.disabled && !field.checkValidity()) {
          revealField(field);
          return;
        }
      }
    }
    if (next > 1 && updateWizardFeedback()?.issues.length) {
      state.fixedPreset = false;
      state.currentPreset = "custom";
      $("v2-preset").value = "custom";
      syncWizardMode();
      showWizardStep(1, false);
      $("v2-structure-summary").focus();
      return;
    }
  }
  if (next === 2) state.keyEditor?.refresh();
  wizardStep = next;
  for (const pane of document.querySelectorAll("[data-wizard-pane]"))
    pane.hidden = Number(pane.dataset.wizardPane) !== next;
  for (const button of document.querySelectorAll("[data-wizard-step]")) {
    const i = Number(button.dataset.wizardStep);
    if (i === next) button.setAttribute("aria-current", "step");
    else button.removeAttribute("aria-current");
    button.classList.toggle("is-complete", i < next);
  }
  $("wizard-back").hidden = next === 0;
  $("wizard-next").hidden = next === 3;
  $("wizard-save").hidden = next !== 3;
  $("wizard-prepare").hidden = next !== 3;
  const steps = wizardSteps();
  $("wizard-progress").textContent =
    `Paso ${steps.indexOf(next) + 1} de ${steps.length}`;
  updateWizardFeedback();
  const heading = document.querySelector(`[data-wizard-pane="${next}"] h3`);
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  $("v2-exam-editor").scrollIntoView({ block: "start", behavior: "instant" });
}
function updateWizardFeedback() {
  if (!$("v2-exam-editor")) return;
  const total = Number($("v2-exam-editor").elements.total.value);
  let keys = {},
    keyError = "";
  try {
    keys = keyValues($("v2-keys").value);
  } catch (error) {
    keyError = error.message;
  }
  const validKey = (v) =>
    /^[ABCDE](?:\/[ABCDE])*$/.test(String(v).trim().toUpperCase());
  const count = Object.entries(keys).filter(
    ([q, v]) => Number(q) >= 1 && Number(q) <= total && validKey(v),
  ).length;
  if (
    Object.entries(keys).some(
      ([q, v]) => Number(q) < 1 || Number(q) > total || !validKey(v),
    )
  )
    keyError =
      "Revisa las claves: usa alternativas A a E y números dentro del cuadernillo.";
  $("v2-keys-count").textContent =
    keyError || `${count} de ${total} claves ingresadas`;
  $("v2-keys-count").classList.toggle("field-error", !!keyError);
  const feedback = $("v2-structure-summary");
  feedback.tabIndex = -1;
  $("wizard-prepare").disabled = true;
  try {
    const { definition: def } = collectEditor({ structureOnly: true });
    const all = def.sections.flatMap((s) => s.questions),
      unique = new Set(all),
      issues = [];
    if (!Number.isInteger(total) || total < 1 || total > 200)
      issues.push("El cuadernillo debe tener entre 1 y 200 preguntas.");
    if (
      !def.sections.length ||
      def.sections.some((s) => !s.questions.length || !s.name.trim())
    )
      issues.push("Completa el nombre y las preguntas de cada curso.");
    if (all.some((q) => q < 1 || q > total))
      issues.push("Hay preguntas fuera del cuadernillo.");
    if (unique.size !== all.length)
      issues.push("Una pregunta aparece en más de un curso.");
    if (unique.size !== total)
      issues.push(`Los cursos cubren ${unique.size} de ${total} preguntas.`);
    if (
      new Set(def.areas.map((a) => a.code)).size !== def.areas.length ||
      def.areas.some(
        (a) =>
          !/^[A-Z0-9_-]{1,20}$/.test(a.code) ||
          a.requiredQuestions < 1 ||
          a.requiredQuestions > total,
      )
    )
      issues.push(
        "Revisa los códigos y las cantidades evaluables de las áreas.",
      );
    for (const s of def.sections)
      for (const a of def.areas) {
        const r = s.rules[a.code];
        if (r.questions.some((q) => !s.questions.includes(q)))
          issues.push(
            `${s.name}, área ${a.code}: hay preguntas fuera del curso.`,
          );
        if (
          !Number.isInteger(r.quota) ||
          r.quota < 0 ||
          r.quota > r.questions.length
        )
          issues.push(
            `${s.name}, área ${a.code}: el cupo supera las preguntas disponibles.`,
          );
      }
    const areaIssues = new Map();
    const totals = def.areas.map((a) => {
      const assigned = def.sections.reduce(
        (sum, s) => sum + (s.rules[a.code]?.quota || 0),
        0,
      );
      if (assigned !== a.requiredQuestions) {
        const key = `${assigned} de ${a.requiredQuestions} preguntas asignadas`;
        areaIssues.set(key, [...(areaIssues.get(key) || []), a.code]);
      }
      return { ...a, assigned };
    });
    for (const [text, codes] of areaIssues)
      issues.push(
        `Área${codes.length > 1 ? "s" : ""} ${codes.join(", ")}: ${text}.`,
      );
    feedback.classList.toggle("error", issues.length > 0);
    feedback.textContent = issues.length
      ? issues.join(" ")
      : `Distribución completa: ${total} preguntas en ${def.sections.length} curso${def.sections.length === 1 ? "" : "s"}. ${def.areas.length} perfil${def.areas.length === 1 ? "" : "es"} con las cantidades correctas.`;
    for (const el of $("v2-sections").querySelectorAll(".v2-section-editor")) {
      el.querySelector(".course-caption strong").textContent =
        el.querySelector("[data-course-name]").value || "Nuevo curso";
      el.querySelector(".course-caption small").textContent =
        el.querySelector("[data-course-range]").value ||
        "Completa la distribución";
    }
    let complete = 0;
    try {
      const { definition } = collectEditor();
      complete = Object.values(definition.keys).filter(
        (k) =>
          k.voidPolicy ||
          k.optionScores ||
          (k.answers.length && k.answers.every((v) => /^[ABCDE]$/.test(v))),
      ).length;
      for (const [name, mapping] of Object.entries(definition.forms))
        if (
          mapping.length !== total ||
          new Set(mapping).size !== total ||
          mapping.some((q) => q < 1 || q > total)
        )
          keyError = `La versión ${name} debe contener todas las preguntas una sola vez.`;
      if (
        Object.values(definition.keys).some(
          (k) =>
            k.optionScores &&
            Object.values(k.optionScores).some((v) => !Number.isFinite(v)),
        )
      )
        keyError = "Revisa los puntajes por alternativa.";
    } catch (error) {
      keyError = error.message;
    }
    $("v2-wizard-review").innerHTML =
      `<div class="wizard-review-grid"><div><strong>${total}</strong><span>preguntas impresas</span></div><div><strong>${def.sections.length}</strong><span>cursos</span></div><div><strong>${complete}/${total}</strong><span>preguntas con clave o regla</span></div></div><div class="v2-card wizard-review-details"><h3>${esc($("v2-exam-editor").elements.titulo.value || "Sin título")}</h3><p>${esc($("v2-exam-editor").elements.ciclo.selectedOptions[0]?.textContent || "")} · ${esc($("v2-exam-editor").elements.fecha.value)}</p>${table(
        ["Perfil", "Preguntas evaluables"],
        totals.map((a) => [
          `${esc(a.code)} · ${esc(a.name)}`,
          `${a.assigned} de ${a.requiredQuestions}`,
        ]),
      )}</div><p class="${keyError ? "field-error" : "v2-help"}">${esc(keyError || (complete === total ? "La clave está completa. Puedes guardar y validar el examen." : "Puedes guardar el borrador y completar las claves después. Para validar se requiere una clave o regla para cada pregunta."))}</p>`;
    $("wizard-prepare").disabled =
      issues.length > 0 || !!keyError || complete !== total;
    return { issues, def };
  } catch (error) {
    feedback.classList.add("error");
    feedback.textContent = error.message;
    $("v2-wizard-review").textContent = error.message;
    return { issues: [error.message] };
  }
}
function syncSimpleTotal() {
  const total = Number($("v2-exam-editor").elements.total.value),
    previous = Number(state.lastTotal);
  if (
    !Number.isInteger(total) ||
    total < 1 ||
    total > 200 ||
    total === previous
  )
    return;
  captureSections();
  if (
    state.areas.length === 1 &&
    state.areas[0].requiredQuestions === previous
  ) {
    state.areas[0].requiredQuestions = total;
    renderAreas();
  }
  if (
    state.sections.length === 1 &&
    state.sections[0].questions.length === previous &&
    state.sections[0].questions.every((q, i) => q === i + 1)
  ) {
    delete state.sections[0]._range;
    state.sections[0].questions = Array.from(
      { length: total },
      (_, i) => i + 1,
    );
    for (const rule of Object.values(state.sections[0].rules)) {
      if (rule.selection === "fixed" && rule.questions.length === previous) {
        delete rule._range;
        rule.questions = [...state.sections[0].questions];
        rule.quota = total;
      }
    }
    renderSections();
  }
  state.lastTotal = total;
  $("v2-preset").value = "custom";
  state.currentPreset = "custom";
  updateWizardFeedback();
}

async function initialize() {
  const session = await window.ingematSession;
  if (!session.usuario) {
    location.assign("/pages/admin-login.html");
    return;
  }
  state.role = session.usuario.role;
  state.timezone = session.timezone || "America/Lima";
  document.body.dataset.accountRole = state.role;
  import("./whatsapp-status.js")
    .then((m) => m.mountWhatsAppStatus())
    .catch(() => {});
  if (state.role !== "admin")
    for (const id of [
      "horarios-section",
      "gestion-ciclos-section",
      "agregar-usuario-section",
      "btn-vista-info",
    ])
      $(id).hidden = true;
  if (!["admin", "recepcion"].includes(state.role))
    for (const id of [
      "justificar-falta-section",
      "subtab-bib-gestion",
      "subtab-bib-prestamos",
    ])
      $(id).hidden = true;
  if (state.role === "recepcion") $("btn-vista-evaluaciones").hidden = true;
  state.username = session.usuario.username;
  const view = $("vista-v2");
  view.innerHTML = await (await fetch("/pages/v2-panel.html")).text();
  if (state.role === "admin")
    state.notificationsUI = import("./notifications.js")
      .then((module) =>
        module.mountNotifications({
          api,
          escape: esc,
          json,
          table,
          badge,
          stamp,
          message,
        }),
      )
      .catch(() => {
        const warning = $("whatsapp-service-warning");
        warning.hidden = true;
        warning.textContent =
          "No se pudo cargar Comunicación. Revisa el paquete Baileys y los archivos de la interfaz. La aplicación sigue funcionando.";
        import("./whatsapp-status.js")
          .then((m) => m.showWhatsAppToast(warning.textContent, "error"))
          .catch(() => {
            warning.hidden = false;
          });
        return null;
      });
  document.body.append($("v2-dialog"));
  $("v2-attendance-date").value = today();
  for (const el of view.querySelectorAll("[data-admin]"))
    el.hidden = state.role !== "admin";
  for (const b of view.querySelectorAll("[data-v2-tab]")) {
    if (
      state.role === "recepcion" &&
      ["exams", "imports"].includes(b.dataset.v2Tab)
    )
      b.hidden = true;
    b.onclick = () =>
      tab(b.dataset.v2Tab).catch((e) => message(e.message, true));
  }
  const guide = await api("/api/v2/guide");
  state.guides = guide.articles;
  $("v2-guide-category").innerHTML =
    '<option value="">Todos los temas</option>' +
    [...new Set(state.guides.map((a) => a.category))]
      .map((c) => `<option>${esc(c)}</option>`)
      .join("");
  await loadCycles();
  await loadStudents();
  if (state.role !== "recepcion") await loadExams();
  $("v2-new").hidden = !["admin", "corrector"].includes(state.role);
  document.addEventListener("click", (e) => {
    const guide = e.target.closest("[data-guide]");
    if (guide) {
      e.preventDefault();
      openGuide(guide.dataset.guide);
    }
  });
  bind("v2-dialog-close", "click", () => $("v2-dialog").close());
  $("v2-dialog").addEventListener("click", (e) => {
    if (e.target === $("v2-dialog")) {
      const r = e.target.getBoundingClientRect();
      if (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      )
        e.target.close();
    }
  });
  bind("wizard-next", "click", () => moveWizard(1));
  bind("wizard-back", "click", () => moveWizard(-1));
  for (const button of document.querySelectorAll("[data-wizard-step]"))
    button.onclick = () =>
      showWizardStep(
        Number(button.dataset.wizardStep),
        Number(button.dataset.wizardStep) > wizardStep,
      );
  $("v2-exam-editor").elements.total.addEventListener(
    "change",
    syncSimpleTotal,
  );
  $("v2-exam-editor").addEventListener(
    "invalid",
    (event) => {
      const pane = event.target.closest("[data-wizard-pane]");
      if (pane) showWizardStep(Number(pane.dataset.wizardPane), false);
      for (
        let parent = event.target.parentElement;
        parent && parent !== pane;
        parent = parent.parentElement
      )
        if (parent.tagName === "DETAILS") parent.open = true;
    },
    true,
  );
  state.keyEditor = mountKeyEditor($("v2-keys"), {
    getDefinition: () => collectEditor({ structureOnly: true }).definition,
    parse: keyValues,
    escape: esc,
  });
  state.manualStudentSearch = mountManualStudentSearch({
    input: $("v2-manual-student-search"),
    hidden: $("v2-manual-student"),
    list: $("v2-manual-student-results"),
    summary: $("v2-manual-student-selected"),
    getStudents: manualEligibleStudents,
  });
  state.manualAnswerEditor = mountKeyEditor($("v2-manual-answers"), {
    getDefinition: manualAnswerDefinition,
    parse: keyValues,
    escape: esc,
    mode: "responses",
  });
  $("v2-exam-editor").addEventListener("input", (event) => {
    if (
      !event.target.matches(
        '[name="titulo"], [name="ciclo"], [name="fecha"], #v2-preset, #v2-template-name, [data-course-area], .key-editor select, .key-editor input',
      )
    )
      state.definitionDirty = true;
    const key = event.target.name;
    if (["correct", "wrong", "blank"].includes(key)) {
      for (const field of $("v2-sections").querySelectorAll(
        `[data-course-${key}]`,
      ))
        if (
          !(
            state.fixedPreset &&
            key !== "correct" &&
            field.closest(".v2-section-editor") ===
              $("v2-sections").firstElementChild
          ) &&
          Number(field.value) === state.defaultScoring[key]
        )
          field.value = event.target.value;
      state.defaultScoring[key] = Number(event.target.value);
    }
    updateWizardFeedback();
  });
  $("v2-exam-editor").addEventListener("change", (event) => {
    if (
      !event.target.matches(
        '[name="titulo"], [name="ciclo"], [name="fecha"], #v2-preset, #v2-template-name, [data-course-area], .key-editor select, .key-editor input',
      )
    )
      state.definitionDirty = true;
    updateWizardFeedback();
  });
  bind("v2-guide-search", "input", renderGuides);
  bind("v2-guide-category", "change", renderGuides);
  bind("v2-attendance-whatsapp", "click", async () => {
    const cycle = $("v2-attendance-cycle").value;
    const { target } = await api(
      `/api/v2/whatsapp/attendance-target?cycle=${encodeURIComponent(cycle)}`,
    );
    const { openDailyReport } = await import("./report-whatsapp.js");
    await openDailyReport({
      cycle,
      target,
      date: $("v2-attendance-date").value,
      shift: $("v2-attendance-shift").value,
    });
  });
  bind("v2-attendance-load", "click", loadAttendance);
  bind("v2-attendance-image", "click", copyAttendanceImage);
  for (const id of [
    "v2-attendance-date",
    "v2-attendance-cycle",
    "v2-attendance-shift",
  ])
    bind(id, "change", loadAttendance);
  bind("v2-refresh-batches", "click", loadBatches);
  bind("v2-clear-batches", "click", async () => {
    const result = await api("/api/v2/imports/clear-history", json({}));
    await loadBatches();
    $("v2-history-status").textContent =
      `${result.hidden} lotes finalizados ocultos. Puedes restaurar la lista.`;
  });
  bind("v2-restore-batches", "click", async () => {
    await api("/api/v2/imports/restore-history", json({}));
    await loadBatches();
    $("v2-history-status").textContent = "Lista restaurada.";
  });

  bind("v2-reload", "click", async () => {
    await loadCycles();
    await loadStudents();
    await loadExams(state.selected?.id);
  });
  bind("v2-manual-replace", "change", () => {
    $("v2-replace-reason").hidden = !$("v2-manual-replace").checked;
    $("v2-manual-reason").required = $("v2-manual-replace").checked;
  });
  bind("v2-exam-select", "change", (e) => selectExam(e.target.value));
  bind("v2-result-area", "change", loadResults);
  bind("v2-result-cycle", "change", loadResults);
  bind("v2-new", "click", async () => {
    await loadCycles();
    await loadStudents();
    state.editor = null;
    const f = $("v2-exam-editor");
    f.reset();
    f.elements.fecha.value = today();
    preset("repaso-unmsm");
    f.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  bind("v2-preset", "change", (e) => {
    const value = e.target.value;
    captureSections();
    const hasWork =
      state.definitionDirty ||
      state.editor != null ||
      $("v2-keys").value.trim();
    if (hasWork) {
      state.pendingPreset = value;
      $("v2-format-confirm").hidden = false;
    } else preset(value);
  });
  bind("v2-format-apply", "click", () => preset(state.pendingPreset));
  bind("v2-format-keep", "click", () => {
    $("v2-preset").value = state.currentPreset;
    $("v2-format-confirm").hidden = true;
  });
  bind("v2-edit", "click", () => {
    const e = state.selected;
    setEditor(e.definition, e.id);
    const f = $("v2-exam-editor");
    f.elements.titulo.value = e.titulo;
    f.elements.ciclo.value = e.ciclo || "*";
    f.elements.fecha.value = e.fecha;
    f.scrollIntoView({ behavior: "smooth" });
  });
  bind("v2-apply-scoring", "click", () => {
    state.definitionDirty = true;
    const f = $("v2-exam-editor");
    for (const course of $("v2-sections").querySelectorAll(
      ".v2-section-editor",
    ))
      for (const key of ["correct", "wrong", "blank"])
        course.querySelector(`[data-course-${key}]`).value =
          f.elements[key].value;
    captureSections();
    message(
      "Puntajes generales aplicados a todos los cursos. Puedes ajustar cada curso por separado.",
    );
  });
  bind("v2-add-area", "click", () => {
    state.definitionDirty = true;
    captureSections();
    captureAreas();
    state.areas.push({
      code: String.fromCharCode(65 + state.areas.length),
      name: "Nueva área",
      requiredQuestions: Number($("v2-exam-editor").elements.total.value),
    });
    renderAreas();
    renderSections();
  });
  bind("v2-add-section", "click", () => {
    state.definitionDirty = true;
    captureSections();
    state.sections.push({ name: "Nuevo curso", questions: [], rules: {} });
    state.expandedCourse = state.sections.length - 1;
    renderSections();
  });
  bind("v2-cancel-edit", "click", () => {
    $("v2-exam-editor").hidden = true;
    $("v2-exam-editor").closest(".v2-panel").classList.remove("is-editing");
  });
  bind("v2-exam-editor", "submit", async (event) => {
    const prepare = event.submitter?.id === "wizard-prepare";
    const payload = collectEditor(),
      id = state.editor;
    const e = await api(
      id ? `/api/v2/exams/${id}` : "/api/v2/exams",
      json(payload, id ? "PUT" : "POST"),
    );
    state.editor = e.id;
    if (prepare) await api(`/api/v2/exams/${e.id}/ready`, json({}));
    await loadExams(e.id);
    message(
      prepare
        ? "Examen validado. Ya puedes imprimir e importar cartillas."
        : "Borrador guardado. Ya puedes imprimir cartillas. Completa las claves para calificar.",
    );
  });
  bind("v2-enable-all-cycles", "click", async () => {
    const e = state.selected;
    if (
      !confirm(`¿Habilitar estudiantes de todos los ciclos en "${e.titulo}"?`)
    )
      return;
    await api(
      `/api/v2/exams/${encodeURIComponent(e.id)}/all-cycles`,
      json({}, "PATCH"),
    );
    await loadExams(e.id);
    if (state.batch) await openBatch(state.batch.id);
    message("El examen ya acepta estudiantes de todos los ciclos.");
  });
  bind("v2-ready", "click", async () => {
    const e = await api(`/api/v2/exams/${state.selected.id}/ready`, json({}));
    await loadExams(e.id);
    message("Examen validado. Ya puedes imprimir e importar cartillas.");
  });
  bind("v2-delete-permanent", "click", async () => {
    const e = state.selected;
    if (!e || state.role !== "admin") return;
    const text = prompt(
      `Se eliminará DEFINITIVAMENTE "${e.titulo}" con sus notas, respuestas, cartillas, lotes, historial y avisos de resultados. Esta operación no se puede deshacer.\n\nEscribe el título exacto del examen para confirmar:`,
    );
    if (text === null) return;
    if (text !== e.titulo)
      throw new Error("El título no coincide. No se eliminó ningún registro.");
    const result = await api(
      `/api/v2/exams/${encodeURIComponent(e.id)}/permanent`,
      json({ confirmation: text }, "DELETE"),
    );
    await loadExams();
    await selectExam("");
    message(
      result.cleanupWarnings?.length
        ? `Examen y registros eliminados. Aviso: ${result.cleanupWarnings.join(" · ")}`
        : "Examen eliminado definitivamente junto con sus registros.",
    );
  });
  bind("v2-archive", "click", async () => {
    if (!confirm("¿Archivar este examen? Sus notas e historial se conservan."))
      return;
    await api(`/api/v2/exams/${state.selected.id}`, { method: "DELETE" });
    await loadExams();
    await selectExam("");
    message("Evaluación archivada.");
  });
  bind("v2-share-results-group", "click", async () => {
    const exam = state.selected;
    if (!exam || !["listo", "publicado"].includes(exam.estado))
      throw new Error("Valida el examen antes de notificar al grupo.");
    const cycle = exam.ciclo || $("v2-result-cycle").value;
    const area = exam.ciclo ? "" : $("v2-result-area").value;
    if (!cycle)
      throw new Error(
        "Selecciona un ciclo en Resultados para elegir su grupo de WhatsApp.",
      );
    const { target } = await api(
      `/api/v2/whatsapp/attendance-target?cycle=${encodeURIComponent(cycle)}`,
    );
    if (!target)
      throw new Error("Configura primero el grupo del ciclo en Comunicación.");
    if (
      !confirm(
        `¿Enviar imágenes del ranking de "${exam.titulo}" para ${cycle}${area ? ` · Área ${area}` : ""} al grupo "${target.subject}"?\n\nCada área tendrá su propia imagen (con páginas si hay muchos alumnos). Se mostrarán nombres, buenas, malas, vacías y puntajes, SIN códigos. Confirma que todos los estudiantes cuentan con autorización para compartir estas calificaciones en ese grupo.`,
      )
    )
      return;
    const result = await api(
      "/api/v2/whatsapp/exam-group-summary",
      json({
        examId: exam.id,
        ...(exam.ciclo ? {} : { cycle, area }),
        groupId: target.id,
        requestId: crypto.randomUUID(),
        confirmAuthorized: true,
      }),
    );
    message(
      result.duplicate
        ? "Esta solicitud ya estaba registrada. Consulta su estado en Comunicación."
        : `${result.images} imagen(es) de ranking por ${result.areas} área(s) puestas en cola para "${target.subject}". Revisa cada envío en Comunicación.`,
    );
  });
  let printGuidanceToken = 0;
  let printLayout;
  const printGuidance = async () => {
    const token = ++printGuidanceToken;
    const exam = state.selected;
    const blank = $("v2-sheet-mode").value === "blank";
    const format = blank ? $("v2-sheet-format").value : "personalized";
    const instructions = $("v2-sheet-instructions");
    const print = $("v2-print");
    const preview = $("v2-print-preview");
    $("v2-sheet-blank").hidden = !blank;
    $("v2-sheet-student-label").hidden = blank;
    $("v2-sheet-edge-label").hidden = format !== "quarter-duplex";
    if (
      !exam?.definition ||
      !["admin", "corrector"].includes(state.role) ||
      !["borrador", "listo", "publicado"].includes(exam.estado)
    ) {
      print.disabled = preview.disabled = true;
      instructions.textContent = "";
      return;
    }
    const count = Number($("v2-sheet-count").value);
    if (blank && (!Number.isInteger(count) || count < 1 || count > 500)) {
      print.disabled = preview.disabled = true;
      instructions.textContent = "Indica entre 1 y 500 cartillas.";
      return;
    }
    try {
      if (printLayout?.exam !== exam || printLayout.format !== format) {
        print.disabled = preview.disabled = true;
        instructions.textContent =
          "Calculando la distribución de las cartillas…";
        const plan = await api(
          `/api/v2/exams/${encodeURIComponent(exam.id)}/sheet-layout?format=${encodeURIComponent(format)}`,
        );
        if (token !== printGuidanceToken || state.selected !== exam) return;
        printLayout = { exam, format, plan };
      }
      const { plan } = printLayout;
      const sheets = Math.ceil(count / plan.perSheet);
      const quantity = `${sheets} ${sheets === 1 ? "hoja" : "hojas"}`;
      const pages = sheets * plan.sides;
      const pageCount = `${pages} ${pages === 1 ? "página" : "páginas"}`;
      let detail;
      if (format === "quarter-duplex") {
        const [front, back] = plan.questionsPerPage;
        const edge = $("v2-sheet-edge").value === "short" ? "corto" : "largo";
        detail = `${front} al frente y ${back} al reverso · ${quantity} A4 ${sheets === 1 ? "horizontal" : "horizontales"}, ${pageCount} · Imprime a doble cara por borde ${edge}.`;
      } else if (format === "half-single") {
        detail = `${quantity} A4 ${sheets === 1 ? "vertical" : "verticales"}, ${pageCount} · Dos cartillas por hoja a una cara.`;
      } else if (format === "personalized") {
        const n = plan.questionsPerPage.length;
        detail = `A4 horizontal · ${n} ${n === 1 ? "página" : "páginas"} por estudiante · Imprime a una cara.`;
      } else {
        const mm = (points) => ((points * 25.4) / 72).toFixed(1);
        detail = `${plan.perSheet} cartillas por A4 · ${mm(plan.width)} × ${mm(plan.height)} mm · ${quantity} a una cara.`;
      }
      instructions.textContent = `${plan.totalQuestions} preguntas · ${detail} Imprime al 100%, sin ajustar ni activar varias páginas por hoja.`;
      print.disabled = preview.disabled = false;
    } catch (error) {
      if (token === printGuidanceToken)
        instructions.textContent = error.message;
    }
  };
  state.printGuidance = printGuidance;
  for (const id of [
    "v2-sheet-mode",
    "v2-sheet-format",
    "v2-sheet-count",
    "v2-sheet-edge",
  ])
    bind(id, "change", printGuidance);
  printGuidance();
  const printURL = () => {
    const e = state.selected;
    const q = new URLSearchParams({ form: $("v2-sheet-form").value });
    if ($("v2-sheet-mode").value === "blank") {
      const count = Number($("v2-sheet-count").value);
      if (!Number.isInteger(count) || count < 1 || count > 500)
        throw new Error("Indica entre 1 y 500 cartillas.");
      q.set("mode", "blank");
      q.set("count", count);
      q.set("format", $("v2-sheet-format").value);
      q.set("edge", $("v2-sheet-edge").value);
    } else if ($("v2-sheet-student").value)
      q.set("code", $("v2-sheet-student").value);
    return `/api/v2/exams/${e.id}/sheets.pdf?${q}`;
  };
  bind("v2-print", "click", () =>
    window.open(printURL(), "_blank", "noopener"),
  );
  bind("v2-print-preview", "click", async () => {
    const response = await fetch(printURL());
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.mensaje || "No se pudo generar la cartilla.");
    }
    const url = URL.createObjectURL(await response.blob());
    showDialog(
      "Previsualizar cartillas",
      '<p class="v2-help">Este es el PDF que puedes descargar e imprimir al 100%. Conserva los márgenes y los marcadores.</p><div class="scan-preview-document" data-print-view></div><a class="v2-button" data-print-download>Descargar este PDF</a>',
    );
    const frame = document.createElement("iframe");
    frame.title = "Vista previa de cartillas";
    frame.src = url;
    $("v2-dialog-body").querySelector("[data-print-view]").append(frame);
    const download = $("v2-dialog-body").querySelector("[data-print-download]");
    download.href = url;
    download.download = "cartillas-ingemat.pdf";
    $("v2-dialog").addEventListener("close", () => URL.revokeObjectURL(url), {
      once: true,
    });
  });
  window.addEventListener("ingemat:scan", async (e) => {
    await tab("imports");
    if (e.detail?.id) $("v2-import-exam").value = e.detail.id;
    updateCSVLink();
  });
  bind("v2-scan-open", "click", async () => {
    await tab("imports");
    $("v2-import-exam").value = state.selected.id;
    updateCSVLink();
  });
  bind("v2-import-exam", "change", updateCSVLink);
  bind("v2-manual-student", "change", async (event) => {
    const code = event.target.value;
    const examId = state.selected?.id;
    const token = ++state.manualLoadToken;
    const u = state.students.find((student) => student.codigo === code);
    const info = $("v2-manual-existing");
    info.hidden = true;
    info.textContent = "";
    $("v2-manual-answers").value = "";
    state.manualAnswerEditor?.reset();
    $("v2-manual-replace").checked = false;
    $("v2-manual-reason").value = "";
    $("v2-replace-reason").hidden = true;
    $("v2-manual-reason").required = false;
    if (
      u?.area &&
      state.selected.definition.areas.some((a) => a.code === u.area)
    )
      $("v2-manual-area").value = u.area;
    if (!code || !examId) return;
    info.textContent = "Buscando respuestas registradas...";
    info.hidden = false;
    try {
      const response = await fetch(
        `/api/v2/exams/${encodeURIComponent(examId)}/student/${encodeURIComponent(code)}/responses`,
        { cache: "no-store" },
      );
      if (
        token !== state.manualLoadToken ||
        $("v2-manual-student").value !== code ||
        state.selected?.id !== examId
      )
        return;
      if (response.status === 404) {
        info.textContent =
          "Este estudiante todavía no tiene respuestas registradas. Puedes ingresar respuestas nuevas.";
        return;
      }
      const stored = await response.json();
      if (!response.ok)
        throw new Error(
          stored.mensaje || "No se pudieron cargar las respuestas.",
        );
      if (
        token !== state.manualLoadToken ||
        $("v2-manual-student").value !== code ||
        state.selected?.id !== examId
      )
        return;
      if (
        [...$("v2-manual-area").options].some(
          (option) => option.value === stored.area,
        )
      )
        $("v2-manual-area").value = stored.area;
      if (
        [...$("v2-manual-form").options].some(
          (option) => option.value === stored.form,
        )
      )
        $("v2-manual-form").value = stored.form;
      const values = Object.entries(stored.respuestas)
        .map(([q, r]) => {
          if (typeof r === "string") return `${q},${r || "-"}`;
          if (r?.status === "blank") return `${q},-`;
          if (r?.status === "uncertain") return null; // Requiere una revisión manual antes de guardar.
          return `${q},${Array.isArray(r?.options) ? r.options.join("/") || "-" : "-"}`;
        })
        .filter(Boolean)
        .join("\n");
      $("v2-manual-answers").value = values;
      state.manualAnswerEditor?.reset();
      $("v2-manual-replace").checked = true;
      $("v2-manual-replace").closest("details").open = true;
      $("v2-replace-reason").hidden = false;
      $("v2-manual-reason").required = true;
      info.textContent =
        "Respuestas anteriores cargadas (" +
        Object.keys(stored.respuestas).length +
        " preguntas). Corrige las marcas necesarias y escribe el motivo antes de guardar. El historial anterior se conservará.";
    } catch (error) {
      if (token === state.manualLoadToken) {
        info.textContent = error.message;
        info.classList.add("warning");
      }
    }
  });
  bind("v2-manual-form", "change", () => state.manualAnswerEditor?.refresh());
  bind("v2-manual", "submit", async () => {
    if (!state.manualStudentSearch?.isSelected()) {
      $("v2-manual-student-search").focus();
      throw new Error(
        "Selecciona un estudiante de los resultados de búsqueda antes de calificar.",
      );
    }
    const replace = $("v2-manual-replace").checked,
      reason = $("v2-manual-reason").value;
    if (replace && reason.trim().length < 5)
      throw new Error("Describe el motivo de la corrección.");
    if (!Object.keys(keyValues($("v2-manual-answers").value)).length)
      throw new Error(
        "Registra las respuestas del estudiante antes de calificar. Puedes marcar una pregunta en blanco.",
      );
    const data = await api(
      `/api/v2/exams/${state.selected.id}/grade`,
      json({
        codigoEstudiante: $("v2-manual-student").value,
        area: $("v2-manual-area").value,
        form: $("v2-manual-form").value,
        respuestas: answerValues($("v2-manual-answers").value),
        allowReplace: replace,
        reason,
      }),
    );
    await loadExams(state.selected.id);
    message(
      `Calificación guardada: ${data.resultado.puntajeTotal} puntos; ${data.resultado.correctas} correctas, ${data.resultado.incorrectas} errores y ${data.resultado.enBlanco} blancos.`,
    );
  });
  state.scanner = mountScanner({
    api,
    escape: esc,
    username: session.usuario.username,
    onUploaded: async (batch) => {
      state.batch = { id: batch.id };
      await loadBatches();
    },
  });
  bind("v2-scan-form", "submit", async () => {
    const files = [...$("v2-scan-files").files];
    if (
      !files.length ||
      files.length > 10 ||
      files.some((f) => f.size > 20 * 1024 * 1024)
    )
      throw new Error("Selecciona de 1 a 10 archivos de hasta 20 MB.");
    const items = files.map((file) => ({
      file,
      name: file.name,
      url: URL.createObjectURL(file),
      pdf: /\.pdf$/i.test(file.name),
    }));
    let selected;
    try {
      selected = await previewScans(items, { escape: esc });
    } finally {
      for (const item of items) URL.revokeObjectURL(item.url);
    }
    if (!selected?.length) return;
    const data = new FormData();
    for (const item of selected) data.append("files", item.file);
    const b = await api("/api/v2/scans", { method: "POST", body: data });
    state.batch = { id: b.id };
    $("v2-scan-files").value = "";
    await loadBatches();
    message(
      "Archivos seleccionados recibidos. El examen se identificará por el QR de cada cartilla.",
    );
  });
  bind("v2-csv-form", "submit", async () => {
    const id = $("v2-import-exam").value;
    if (!id) throw new Error("Selecciona un examen.");
    const file = $("v2-csv-file").files[0];
    if (!file || file.size > 2 * 1024 * 1024)
      throw new Error("Selecciona un CSV de hasta 2 MB.");
    const b = await api(
      `/api/v2/exams/${id}/import-csv`,
      json({ csv: await file.text() }),
    );
    state.batch = { id: b.id };
    await loadBatches();
    message(
      "CSV validado. Revisa la previsualización y confirma la importación.",
    );
  });
  bind("v2-account-form", "submit", async (e) => {
    await api(
      "/api/v2/accounts",
      json(Object.fromEntries(new FormData(e.target))),
    );
    e.target.reset();
    await loadSettings();
    message("Cuenta creada. La contraseña debe cambiarse al iniciar sesión.");
  });
  bind("v2-backup", "click", async () => {
    const r = await api("/api/v2/backup", json({}));
    $("v2-backup-result").innerHTML =
      `<p>${esc(r.mensaje)}</p><a href="/api/v2/backups/${encodeURIComponent(r.filename)}" class="v2-button secondary">Descargar copia</a>`;
  });
  bind("v2-save-template", "click", async () => {
    const name = $("v2-template-name").value.trim();
    if (!name) {
      $("v2-template-name").focus();
      throw new Error("Escribe un nombre para guardar la plantilla.");
    }
    await api(
      "/api/v2/templates",
      json({
        name,
        definition: collectEditor().definition,
        fixedStructure: $("v2-template-fixed").checked,
      }),
    );
    await loadTemplates();
    $("v2-template-feedback").textContent =
      "Plantilla guardada. La encontrarás en Datos al crear otro examen.";
  });
  bind("v2-revise", "click", reviseKeysDialog);
  state.poll = setInterval(() => {
    if (state.tab === "imports" && !document.hidden && !$("vista-v2").hidden)
      loadBatches().catch(() => {});
  }, 4000);
  renderGuides();
}
function updateCSVLink() {
  $("v2-csv-template").href = $("v2-import-exam").value
    ? `/api/v2/exams/${$("v2-import-exam").value}/csv-template`
    : "#";
}
function reviseKeysDialog() {
  const e = state.selected;
  const noPenalty = compact(
    Object.keys(e.definition.keys)
      .filter((q) => e.definition.keys[q].noPenalty)
      .map(Number),
  );
  const annulled = compact(
    Object.keys(e.definition.keys)
      .filter((q) => e.definition.keys[q].voidPolicy)
      .map(Number),
  );
  showDialog(
    "Revisar claves y reglas",
    `<form id="v2-revise-form"><p>Al confirmar se recalculan automáticamente todas las respuestas registradas. Se guarda el historial y el examen vuelve a Listo para revisar antes de publicarlo otra vez.</p>
    <details><summary>Pegar una lista de claves (opcional)</summary><label>Claves corregidas<textarea id="v2-revision-keys" rows="9" required>${esc(
      Object.entries(e.definition.keys)
        .map(([n, k]) => `${n},${k.answers.join("/")}`)
        .join("\n"),
    )}</textarea></label></details>
    <section class="stack" aria-labelledby="revision-rules-title"><h4 id="revision-rules-title">Excepciones de puntaje</h4>
      <label>Preguntas sin penalización<input id="v2-revision-no-penalty" value="${esc(noPenalty)}" placeholder="Ej.: 1-10"></label>
      <label>Preguntas anuladas<input id="v2-revision-void" value="${esc(annulled)}" placeholder="Ej.: 42,67"></label>
      <label>Regla de anulación<select id="v2-revision-policy"><option value="preserve">Conservar reglas actuales (nuevas: otorgar puntos)</option><option value="credit">Otorgar puntos a todas las indicadas</option><option value="exclude">Excluir del puntaje todas las indicadas</option></select></label>
      <label>Puntos por alternativa (número,A,B,C,D,E)<textarea id="v2-revision-option-scores" rows="3" placeholder="15,20,15,10,5,0">${esc(optionScoreText(e.definition.keys))}</textarea></label>
      <p class="v2-help">Deja vacía una lista para quitar esas excepciones. Revisa los valores contra el reglamento antes de confirmar.</p>
    </section>
    <details><summary>¿Qué son las versiones A/B?</summary><p>Son órdenes diferentes de las mismas preguntas. Si la primera pregunta de B corresponde a la 51 del original, el lector aplica la clave de la 51. No son revisiones de notas. El orden de las versiones queda fijado al validar, para conservar la interpretación de respuestas y cartillas ya registradas.</p><p class="v2-help">Versiones de este examen: ${esc(Object.keys(e.definition.forms).join(", "))}. Para cambiar su orden crea un simulacro nuevo.</p></details>
    <label>Motivo de la corrección<input id="v2-revision-reason" required minlength="5"></label>
    <button type="submit" class="v2-button">Aplicar cambios y recalcular</button></form>`,
  );
  mountKeyEditor($("v2-revision-keys"), {
    getDefinition: () => e.definition,
    parse: keyValues,
    escape: esc,
  }).reset();
  bind("v2-revise-form", "submit", async () => {
    const total = e.definition.totalQuestions,
      values = keyValues($("v2-revision-keys").value),
      noPenalty = questionSet($("v2-revision-no-penalty").value, total),
      annulled = questionSet($("v2-revision-void").value, total),
      scores = optionScoreValues($("v2-revision-option-scores").value, total),
      keys = structuredClone(e.definition.keys),
      policy = $("v2-revision-policy").value;
    if (Object.keys(values).some((q) => Number(q) < 1 || Number(q) > total))
      throw new Error(
        "Las claves deben corresponder a preguntas del cuadernillo.",
      );
    for (const [q, key] of Object.entries(keys)) {
      key.answers = (values[q] || "").toUpperCase().split("/").filter(Boolean);
      key.noPenalty = noPenalty.has(Number(q));
      key.voidPolicy = annulled.has(Number(q))
        ? policy === "preserve"
          ? key.voidPolicy || "credit"
          : policy
        : null;
      if (scores[q]) key.optionScores = scores[q];
      else delete key.optionScores;
    }
    await api(
      `/api/v2/exams/${e.id}/revise-keys`,
      json({ keys, reason: $("v2-revision-reason").value }),
    );
    $("v2-dialog").close();
    await loadExams(e.id);
    message(
      "Nueva revisión aplicada. Puntajes y ranking recalculados. Comprueba las notas antes de volver a publicar.",
    );
  });
}

export const v2Ready = initialize();
export async function openV2Panel(name) {
  await v2Ready;
  return tab(name);
}
export async function openV2Guide(id) {
  await v2Ready;
  return openGuide(id);
}
