// Proyecto/Public/js/admin/users.js

import { initPhotoEditor, openPhotoEditor } from "./profile-photo.js";
import { initAccordion } from "./accordion.js";
import { initEditStudentDetails, populateEditStudentDetails } from "./user-edit-guardians.js";

export let allUserOptions = []; // Exportado para usar en otros módulos
let currentAutocompleteFocus = -1; // Para navegación por teclado
let fullHorariosConfig = {}; // <-- NUEVO: Caché para la config de horarios

// Helper cliente: obtener nombre completo desde objetos usuario
// Devuelve preferentemente "APELLIDO NOMBRE" (sin coma). Usa heurística para registros legacy.
function getFullNameClient(u = {}) {
  if (!u) return "";
  const apellido = u.apellido ? String(u.apellido).trim() : "";
  const nombre = u.nombre ? String(u.nombre).trim() : "";
  if (apellido && nombre) return `${apellido} ${nombre}`;
  if (nombre) return nombre;
  return "";
}

/**
 * Crea la estructura HTML para los elementos de lista de usuarios.
 */
const escapeUser = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
function crearListaUsuarios(usuarios, esDocente = false) {
  return usuarios
    .map((u) => {
      const name = escapeUser(getFullNameClient(u));
      const details = [!esDocente && u.turno, ...(u.dias_asistencia || [])]
        .filter(Boolean)
        .join(" · ");
      const archive = u.rol === "estudiante" && document.body.dataset.accountRole === "admin"
        ? `<button type="button" class="btn-archivar" title="Archivar estudiante" aria-label="Archivar a ${name}"><i class="bi bi-archive" aria-hidden="true"></i></button>`
        : "";
      return `<li class="person-row"><div class="person-identity"><span>${u.foto ? `<img loading="lazy" class="person-photo" alt="" src="${escapeUser(u.foto)}">` : ""}<strong>${escapeUser(u.codigo)}</strong> · ${name}</span><small>${escapeUser(details)}</small></div><div class="person-actions"><button type="button" class="btn-edit-usuario" title="Editar usuario" aria-label="Editar a ${name}"><i class="bi bi-pencil" aria-hidden="true"></i></button><button type="button" class="btn-barcode" title="Generar carnet" aria-label="Carnet de ${name}"><i class="bi bi-person-badge" aria-hidden="true"></i></button>${archive}<button type="button" class="btn-eliminar" title="Eliminar usuario" aria-label="Eliminar a ${name}"><i class="bi bi-trash" aria-hidden="true"></i></button></div></li>`;
    })
    .join("");
}

function normalizeSearch(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}
export function filterArchivedStudents() {
  const search = document.getElementById("archived-student-search"),
    list = document.getElementById("archived-students-list"),
    status = document.getElementById("archived-student-status");
  if (!list || !search || !status) return;
  const tokens = normalizeSearch(search.value).split(/\s+/).filter(Boolean);
  let visible = 0;
  for (const item of list.querySelectorAll(".person-row")) {
    const haystack = normalizeSearch(item.textContent);
    item.hidden = !tokens.every(token => haystack.includes(token));
    if (!item.hidden) visible++;
  }
  status.textContent = search.value.trim()
    ? `${visible} coincidencia${visible === 1 ? "" : "s"} entre estudiantes archivados.`
    : `${visible} estudiante${visible === 1 ? "" : "s"} archivado${visible === 1 ? "" : "s"}.`;
}
async function updateArchive(code, archived) {
  const response = await fetch(`/api/usuarios/${encodeURIComponent(code)}/archive`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ archived }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.mensaje || "No se pudo actualizar el estudiante.");
  await cargarUsuarios(true);
}
function mountArchiveControls() {
  document.querySelectorAll(".btn-archivar").forEach(button => {
    button.onclick = async () => {
      const item = button.closest(".person-row");
      const code = item.querySelector("strong")?.textContent.trim();
      if (!code || !confirm(`¿Archivar al estudiante ${item.querySelector(".person-identity span").textContent.trim()}?\n\nSe conservará todo su historial, pero no se contará como alumno activo ni podrá registrar nuevas asistencias.`)) return;
      button.disabled = true;
      try { await updateArchive(code, true); }
      catch (error) { alert(error.message); button.disabled = false; }
    };
  });
  document.querySelectorAll(".btn-restaurar").forEach(button => {
    button.onclick = async () => {
      const code = button.dataset.code;
      if (!code || !confirm(`¿Restaurar al estudiante ${code} al directorio activo?`)) return;
      button.disabled = true;
      try { await updateArchive(code, false); }
      catch (error) { alert(error.message); button.disabled = false; }
    };
  });
}
/**
 * Asigna eventos de eliminación a los botones de la lista.
 */
function agregarEventosEliminar() {
  document.querySelectorAll(".btn-eliminar").forEach((btn) => {
    const li = btn.closest("li");
    btn.onclick = async function (e) {
      e.stopPropagation();
      const nombreCompleto = li.textContent.trim();
      const nombre = nombreCompleto.split(" - ")[1]
        ? nombreCompleto.split(" - ")[1].split("(")[0].trim()
        : nombreCompleto.split(" - ")[0].trim();

      if (confirm(`¿Seguro que deseas eliminar a:\n${nombre}?`)) {
        const codigo = li.querySelector("strong")
          ? li.querySelector("strong").textContent.trim()
          : li.textContent.split(" - ")[0].trim();
        const response = await fetch(`/api/usuarios/${codigo}`, {
          method: "DELETE",
        });
        const result = await response.json();
        if (!response.ok) {
          alert(result.mensaje || "No se pudo eliminar el usuario.");
          return;
        }
        cargarUsuarios(true); // Recargar ambas vistas
      }
    };
  });
}

// --- NUEVA FUNCIÓN PARA EVENTOS DE EDITAR ---
/**
 * Asigna eventos de edición (abrir modal) a los botones de la lista.
 */
function agregarEventosEditar() {
  document.querySelectorAll(".btn-edit-usuario").forEach((btn) => {
    const li = btn.closest("li");
    if (li) {
      btn.onclick = function (e) {
        e.stopPropagation();
        const codigo = li.querySelector("strong")
          ? li.querySelector("strong").textContent.trim()
          : li.textContent.split(" - ")[0].trim();
        abrirModalEditar(codigo);
      };
    }
  });
}

function agregarEventosBarcode() {
  document.querySelectorAll(".btn-barcode").forEach((btn) => {
    const li = btn.closest("li");
    if (li) {
      btn.onclick = function (e) {
        e.stopPropagation();
        const codigo = li.querySelector("strong")
          ? li.querySelector("strong").textContent.trim()
          : li.textContent.split(" - ")[0].trim();
        // No necesitamos el nombre separado aquí, usamos el código para buscar
        mostrarBarcodeModal(codigo);
      };
    }
  });
}

function mostrarBarcodeModal(codigo) {
  const modal = document.getElementById("barcode-modal");
  const canvas = document.getElementById("barcode-canvas");
  const txt = document.getElementById("barcode-text");
  const download = document.getElementById("download-barcode");

  if (!modal || !canvas || !txt || !download) return;

  // Buscar datos del usuario por codigo desde la caché
  const user = allUserOptions.find((u) => u.codigo === codigo);
  if (!user) {
    txt.textContent = `Usuario ${codigo} no encontrado`;
    modal.style.display = "block";
    return;
  }

  txt.textContent = `${getFullNameClient(user)} (${codigo})`;

  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  canvas.dataset.cardCode = codigo;
  download.removeAttribute("href");
  Promise.all([loadCardLogo(), loadPortrait(user)]).then(([logo, photo]) => {
    if (canvas.dataset.cardCode !== codigo) return;
    drawCard(canvas, user, logo, photo);
    download.href = canvas.toDataURL("image/png");
    download.download = `carnet-${user.codigo}.png`;
  });

  modal.style.display = "block";

  const closeBtn = document.getElementById("close-barcode");
  if (closeBtn) closeBtn.onclick = () => (modal.style.display = "none");

  window.onclick = function (event) {
    if (event.target === modal) modal.style.display = "none";
  };

  // Notas: cargar y guardar en archivo separado via API
  const notesTextarea = document.getElementById("barcode-notes");
  const saveNotesBtn = document.getElementById("save-barcode-notes");
  const notesMsg = document.getElementById("barcode-notes-msg");

  if (notesTextarea) notesTextarea.value = "";
  if (notesMsg) notesMsg.textContent = "";

  // Cargar notas existentes
  (async () => {
    try {
      const res = await fetch(`/api/notes/${encodeURIComponent(codigo)}`);
      if (res.ok) {
        const data = await res.json();
        if (notesTextarea) notesTextarea.value = data.notas || "";
      }
    } catch (e) {
      console.warn("No se pudieron cargar las notas:", e);
    }
  })();

  if (saveNotesBtn) {
    // evitar duplicar listeners
    saveNotesBtn.onclick = async function (e) {
      e.preventDefault();
      if (!notesTextarea) return;
      saveNotesBtn.disabled = true;
      const payload = { notas: notesTextarea.value.trim() };
      try {
        const res = await fetch(`/api/notes/${encodeURIComponent(codigo)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.mensaje || "Error guardando notas");
        if (notesMsg) {
          notesMsg.style.color = "green";
          notesMsg.textContent = "Notas guardadas";
          setTimeout(() => (notesMsg.textContent = ""), 2000);
        }
      } catch (err) {
        if (notesMsg) {
          notesMsg.style.color = "red";
          notesMsg.textContent = `Error: ${err.message}`;
        }
      } finally {
        saveNotesBtn.disabled = false;
      }
    };
  }
}

// --- NUEVA FUNCIÓN PARA ABRIR Y POBLAR EL MODAL DE EDICIÓN ---
async function abrirModalEditar(codigo) {
  const modal = document.getElementById("edit-user-modal");
  if (!modal) return;

  const user = allUserOptions.find((u) => u.codigo === codigo);
  if (!user) {
    alert("Error: No se pudieron encontrar los datos del usuario.");
    return;
  }

  openPhotoEditor(user);
  // Poblar el formulario
  document.getElementById("edit-original-codigo").value = user.codigo || "";
  document.getElementById("edit-codigo").value = user.codigo || "";
  document.getElementById("edit-nombre").value = user.nombre || "";
  document.getElementById("edit-apellido").value = user.apellido || "";
  document.getElementById("edit-rol").value = user.rol || "estudiante";
  document.getElementById("edit-turno").value = user.turno || "";
  document.getElementById("edit-ciclo").value = user.ciclo || "";

  // Poblar select de ciclos (si aún no está poblado)
  const cicloSelect = document.getElementById("edit-ciclo");
  if (cicloSelect.options.length <= 1) {
    const addCicloSelect = document.getElementById("ciclo");
    if (addCicloSelect) {
      cicloSelect.innerHTML = addCicloSelect.innerHTML;
      cicloSelect.value = user.ciclo || ""; // Re-seleccionar
    }
  }

  // Configurar campos condicionales (rol, turno, ciclo)
  const esEstudiante = user.rol === "estudiante";
  const esDocente = user.rol === "docente";
  document.getElementById("edit-turno").disabled = !esEstudiante;
  document.getElementById("edit-ciclo").disabled = !esEstudiante;
  document.getElementById("edit-dias-asistencia-selector").style.display =
    esEstudiante || esDocente ? "block" : "none";

  // Marcar días de asistencia
  const diasContainer = document.getElementById(
    "edit-dias-asistencia-selector",
  );
  diasContainer.querySelectorAll(".day-btn").forEach((btn) => {
    const day = btn.getAttribute("data-day");
    if (user.dias_asistencia && user.dias_asistencia.includes(day)) {
      btn.classList.add("active");
    } else {
      btn.classList.remove("active");
    }
  });

  // Cargar apoderados y área antes de permitir guardar, para no sobrescribir datos anteriores.
  const feedback = document.getElementById("msg-editar-usuario");
  feedback.style.display = "none";
  populateEditStudentDetails();
  const editor = document.getElementById("edit-student-details");
  editor.hidden = !esEstudiante;
  editor.disabled = !esEstudiante;
  modal.style.display = "block";
  const submit = modal.querySelector('#form-editar button[type="submit"]');
  submit.disabled = esEstudiante;
  if (esEstudiante) {
    try {
      const response = await fetch("/api/v2/students");
      if (!response.ok) throw new Error("No se pudieron consultar los apoderados.");
      const students = await response.json();
      const student = students.find(item => item.codigo === user.codigo);
      if (!student) throw new Error("No se encontraron los datos actuales del estudiante.");
      // Una búsqueda antigua no debe poblar el formulario de otro usuario.
      if (modal.style.display !== "block" ||
          document.getElementById("edit-original-codigo").value !== user.codigo) return;
      populateEditStudentDetails(student);
      submit.disabled = false;
    } catch (error) {
      feedback.textContent = error.message + " Cierra y vuelve a abrir el formulario.";
      feedback.className = "form-message error";
      feedback.style.display = "block";
    }
  }
}

// --- INICIO LÓGICA DE AUTOCOMPLETADO ---

/**
 * Cierra todas las listas de autocompletado activas.
 */
function closeAllAutocompleteLists(elmnt) {
  const items = document.getElementById("justificar-resultados");
  if (items) {
    items.innerHTML = ""; // Limpiamos los items
  }
  currentAutocompleteFocus = -1;
}

/**
 * Añade la clase 'activa' para navegación por teclado.
 */
function addAutocompleteActive(items) {
  if (!items) return false;
  removeAutocompleteActive(items);
  if (currentAutocompleteFocus >= items.length) currentAutocompleteFocus = 0;
  if (currentAutocompleteFocus < 0) currentAutocompleteFocus = items.length - 1;

  const activeItem = items[currentAutocompleteFocus];
  if (activeItem) {
    activeItem.classList.add("autocomplete-active");
    activeItem.scrollIntoView({ block: "nearest" });
  }
}

/**
 * Remueve la clase 'activa' de los items.
 */
function removeAutocompleteActive(items) {
  for (let i = 0; i < items.length; i++) {
    items[i].classList.remove("autocomplete-active");
  }
}

/**
 * Inicializa los listeners para el nuevo autocompletado.
 */
function initAutocomplete() {
  const input = document.getElementById("justificar-usuario-filtro");
  const hiddenInput = document.getElementById("justificar-alumno-hidden");
  const resultsContainer = document.getElementById("justificar-resultados");

  if (!input || !hiddenInput || !resultsContainer) {
    console.error(
      "Faltan elementos del autocompletado (input, hidden, o results).",
    );
    return;
  }

  // Listener para cuando el usuario escribe
  input.addEventListener("input", function (e) {
    const val = this.value;
    closeAllAutocompleteLists();
    if (!val || val.length < 2) {
      hiddenInput.value = ""; // Limpiamos el valor si no hay texto
      return false;
    }

    const valNorm = val
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, ""); // Rango correcto para acentos

    allUserOptions.forEach((user) => {
      const fullNameStr = getFullNameClient(user) || "";
      const searchStr = `${fullNameStr} ${user.codigo || ""} ${
        user.rol || ""
      }`.trim();
      const userNameNorm = searchStr
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, ""); // Rango correcto para acentos

      const index = userNameNorm.indexOf(valNorm);

      if (index !== -1) {
        const itemDiv = document.createElement("div");
        itemDiv.classList.add("autocomplete-item");

        // Resaltar la coincidencia
        // find display version and highlight in it
        const displayName = fullNameStr;
        // compute highlight positions on searchable string; for simplicity highlight in displayName if substring found
        const dispNorm = displayName
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "");
        const dispIndex = dispNorm.indexOf(valNorm);
        let highlighted = displayName;
        if (dispIndex !== -1) {
          highlighted =
            displayName.substring(0, dispIndex) +
            "<strong>" +
            displayName.substring(dispIndex, dispIndex + val.length) +
            "</strong>" +
            displayName.substring(dispIndex + val.length);
        }
        itemDiv.innerHTML = highlighted + ` <small>(${user.rol})</small>`;

        // Guardar los datos en el div
        itemDiv.dataset.codigo = user.codigo;
        itemDiv.dataset.nombre = fullNameStr;

        // Listener de clic para el item
        itemDiv.addEventListener("click", function (e) {
          input.value = this.dataset.nombre;
          hiddenInput.value = this.dataset.codigo;
          closeAllAutocompleteLists();
        });
        resultsContainer.appendChild(itemDiv);
      }
    });
  });

  // Listener para navegación por teclado
  input.addEventListener("keydown", function (e) {
    let items = resultsContainer.getElementsByClassName("autocomplete-item");
    if (e.keyCode == 40) {
      // Flecha Abajo
      currentAutocompleteFocus++;
      addAutocompleteActive(items);
      e.preventDefault();
    } else if (e.keyCode == 38) {
      // Flecha Arriba
      currentAutocompleteFocus--;
      addAutocompleteActive(items);
      e.preventDefault();
    } else if (e.keyCode == 13) {
      // Enter
      e.preventDefault();
      if (currentAutocompleteFocus > -1 && items[currentAutocompleteFocus]) {
        items[currentAutocompleteFocus].click();
      }
    } else if (e.keyCode == 27) {
      // Escape
      closeAllAutocompleteLists();
      input.value = "";
      hiddenInput.value = "";
    }
  });

  // Cerrar la lista al hacer clic fuera
  document.addEventListener("click", function (e) {
    if (e.target !== input) {
      closeAllAutocompleteLists(e.target);
    }
  });
}

// --- FIN LÓGICA DE AUTOCOMPLETADO ---

/**
 * Carga y renderiza la lista de usuarios.
 */
export async function cargarUsuarios(forceReload = false) {
  // --- Referencias a elementos del DOM ---
  const resUsuarios = await fetch("/api/usuarios");
  if (!resUsuarios.ok) throw new Error("No se pudo cargar el directorio de estudiantes.");
  const usuarios = await resUsuarios.json();
  const isAdmin = document.body.dataset.accountRole === "admin";
  let archived = [];
  if (isAdmin) {
    const archiveResponse = await fetch("/api/usuarios?archived=1", { cache: "no-store" });
    if (!archiveResponse.ok) throw new Error("No se pudo cargar la lista de estudiantes archivados.");
    archived = await archiveResponse.json();
  }

  // --- LÓGICA DE FILTRO (NUEVA) ---
  // Guardar todos los usuarios ordenados en el caché (orden por apellido cuando exista)
  allUserOptions = usuarios.sort((a, b) => {
    const ka = (
      a.apellido ? String(a.apellido).trim() : getFullNameClient(a)
    ).toUpperCase();
    const kb = (
      b.apellido ? String(b.apellido).trim() : getFullNameClient(b)
    ).toUpperCase();
    return ka.localeCompare(kb, "es");
  });
  // --- FIN LÓGICA DE FILTRO ---

  const resCiclos = await fetch("/api/ciclos");
  const ciclosData = await resCiclos.json();
  const ciclosOrdenados = ciclosData.ciclos;

  const ciclos = {};
  const docentes = [];
  usuarios.forEach((u) => {
    if (u.rol === "estudiante") {
      if (!ciclos[u.ciclo]) ciclos[u.ciclo] = [];
      ciclos[u.ciclo].push(u);
    } else {
      docentes.push(u);
    }
  });

  // --- Vista Usuarios (Acordeón) ---
  const usuariosCompletaDiv = document.getElementById("vista-usuarios-list");
  if (usuariosCompletaDiv && (forceReload || !usuariosCompletaDiv.innerHTML)) {
    usuariosCompletaDiv.innerHTML = "";

    // --- NUEVO: Renderizar Docentes Primero ---
    docentes.sort((a, b) => {
      const ka = (
        a.apellido ? String(a.apellido).trim() : getFullNameClient(a)
      ).toUpperCase();
      const kb = (
        b.apellido ? String(b.apellido).trim() : getFullNameClient(a)
      ).toUpperCase();
      return ka.localeCompare(kb, "es");
    });
    if (docentes.length > 0) {
      usuariosCompletaDiv.innerHTML += `
        <div class="accordion-item">
          <button class="accordion-header active" data-target="ciclo-docentes">
            <span>Docentes (${docentes.length})</span>
            <i class="bi bi-chevron-down"></i>
          </button>
          <div id="ciclo-docentes" class="accordion-content show">
            <ul>${crearListaUsuarios(docentes, true)}</ul>
          </div>
        </div>
      `;
    }

    ciclosOrdenados.forEach((ciclo, index) => {
      const grupo = ciclos[ciclo] || [];
      const count = grupo.length;

      if (count === 0) return;

      grupo.sort((a, b) => {
        if (a.turno === "mañana" && b.turno === "tarde") return -1;
        if (a.turno === "tarde" && b.turno === "mañana") return 1;
        const ka = (
          a.apellido ? String(a.apellido).trim() : getFullNameClient(a)
        ).toUpperCase();
        const kb = (
          b.apellido ? String(b.apellido).trim() : getFullNameClient(a)
        ).toUpperCase();
        return ka.localeCompare(kb, "es");
      });

      // Solo activa el primero si NO hay docentes
      const isActive = index === 0 && docentes.length === 0 ? "active" : "";
      const show = index === 0 && docentes.length === 0 ? "show" : "";

      usuariosCompletaDiv.innerHTML += `
          <div class="accordion-item">
            <button class="accordion-header ${isActive}" data-target="ciclo-${escapeUser(ciclo)}">
              <span>${escapeUser(ciclo)} (${count} estudiantes)</span>
              <i class="bi bi-chevron-down"></i>
            </button>
            <div id="ciclo-${escapeUser(ciclo)}" class="accordion-content ${show}">
              <div class="turno-tabs" data-ciclo="${escapeUser(ciclo)}">
                <button class="turno-tab active" data-turno="mañana">Mañana (${
                  grupo.filter((u) => u.turno === "mañana").length
                })</button>
                <button class="turno-tab" data-turno="tarde">Tarde (${
                  grupo.filter((u) => u.turno === "tarde").length
                })</button>
              </div>
              <div class="turno-content">
                <div class="turno-panel" data-turno="mañana" style="display:block;">
                  <ul>${crearListaUsuarios(
                    grupo.filter((u) => u.turno === "mañana"),
                  )}</ul>
                </div>
                <div class="turno-panel" data-turno="tarde" style="display:none;">
                  <ul>${crearListaUsuarios(
                    grupo.filter((u) => u.turno === "tarde"),
                  )}</ul>
                </div>
              </div>
            </div>
          </div>
        `;
    });

    initAccordion();
  }

  if (!usuariosCompletaDiv.children.length)
    usuariosCompletaDiv.innerHTML =
      '<div class="v2-empty">Todavía no hay estudiantes o docentes. Usa Nuevo usuario para registrar el primero.</div>';

  const archivedList = document.getElementById("archived-students-list");
  if (archivedList && isAdmin) {
    archivedList.innerHTML = archived.map(u => {
      const name = escapeUser(getFullNameClient(u)),
        details = escapeUser([u.ciclo, u.turno].filter(Boolean).join(" · ")),
        when = u.archived_at ? new Date(u.archived_at).toLocaleDateString("es-PE") : "";
      return `<li class="person-row"><div class="person-identity"><span>${u.foto ? `<img loading="lazy" class="person-photo" alt="" src="${escapeUser(u.foto)}">` : ""}<strong>${escapeUser(u.codigo)}</strong> · ${name}</span><small>${details} · Archivado: ${escapeUser(when)}</small></div><div class="person-actions"><button type="button" class="btn-restaurar" data-code="${escapeUser(u.codigo)}" aria-label="Restaurar a ${name}" title="Restaurar al directorio activo"><i class="bi bi-arrow-counterclockwise" aria-hidden="true"></i> Restaurar</button></div></li>`;
    }).join("") || '<li class="people-archive-empty">No hay estudiantes archivados.</li>';
    filterArchivedStudents();
  }
  agregarEventosEliminar();
  agregarEventosBarcode();
  agregarEventosEditar(); // <-- AÑADIDO
  mountArchiveControls();
  document.getElementById("people-search")?.dispatchEvent(new Event("input"));
  initTurnoTabs();
  initExportUI();
}

/**
 * Obtiene los días de asistencia seleccionados en el formulario.
 */
function getSelectedDays() {
  const selectedDays = [];
  document.querySelectorAll(".day-btn.active").forEach((button) => {
    selectedDays.push(button.getAttribute("data-day"));
  });
  return selectedDays;
}

// --- *** HELPERS PARA EL SELECTOR DE HORA *** ---
function populateTimeSelects(hrSelect, minSelect) {
  for (let i = 1; i <= 12; i++) {
    const val = i.toString().padStart(2, "0");
    hrSelect.options.add(new Option(val, val));
  }
  for (let i = 0; i < 60; i++) {
    const val = i.toString().padStart(2, "0");
    minSelect.options.add(new Option(val, val));
  }
}

function setPickerFrom24h(time24h, hrSelect, minSelect, ampmSelect) {
  if (!time24h || !hrSelect || !minSelect || !ampmSelect) return;

  try {
    const [hours, minutes] = time24h.split(":").map(Number);
    const ampm = hours >= 12 ? "PM" : "AM";
    let hr12 = hours % 12;
    if (hr12 === 0) hr12 = 12;

    hrSelect.value = hr12.toString().padStart(2, "0");
    minSelect.value = minutes.toString().padStart(2, "0");
    ampmSelect.value = ampm;
  } catch (e) {
    console.error(`Error al setear picker desde 24h: ${time24h}`, e);
    // No hacer nada, dejar los valores por defecto
  }
}

function convert24hTo12h(time24h) {
  if (!time24h) return "";
  try {
    const [hours, minutes] = time24h.split(":").map(Number);
    const ampm = hours >= 12 ? "PM" : "AM";
    let hr12 = hours % 12;
    if (hr12 === 0) hr12 = 12;
    return `${hr12.toString().padStart(2, "0")}:${minutes
      .toString()
      .padStart(2, "0")} ${ampm}`;
  } catch (e) {
    console.error("Error convirtiendo 24h a 12h:", time24h, e);
    return "Error";
  }
}

// --- FUNCIÓN cargarHorarios (MODIFICADA) ---
export async function cargarHorarios() {
  // 1. Referencias a todos los elementos del picker
  const em_hr = document.getElementById("entrada-manana-hr");
  const em_min = document.getElementById("entrada-manana-min");
  const em_ampm = document.getElementById("entrada-manana-ampm");
  const tm_hr = document.getElementById("tolerancia-manana-hr");
  const tm_min = document.getElementById("tolerancia-manana-min");
  const tm_ampm = document.getElementById("tolerancia-manana-ampm");
  const et_hr = document.getElementById("entrada-tarde-hr");
  const et_min = document.getElementById("entrada-tarde-min");
  const et_ampm = document.getElementById("entrada-tarde-ampm");
  const tt_hr = document.getElementById("tolerancia-tarde-hr");
  const tt_min = document.getElementById("tolerancia-tarde-min");
  const tt_ampm = document.getElementById("tolerancia-tarde-ampm");
  const summaryManana = document.getElementById("summary-manana");
  const summaryTarde = document.getElementById("summary-tarde");
  const cicloSelect = document.getElementById("horarios-ciclo-select");

  if (!cicloSelect || !em_hr) return; // Salir si los elementos no están

  // 2. Rellenar los pickers (HH, MM) solo una vez
  if (em_hr.options.length === 0) {
    console.log("Rellenando selectores de hora por primera vez.");
    populateTimeSelects(em_hr, em_min);
    populateTimeSelects(tm_hr, tm_min);
    populateTimeSelects(et_hr, et_min);
    populateTimeSelects(tt_hr, tt_min);
  }

  try {
    // 3. Obtener la lista de ciclos (de /api/ciclos)
    const resCiclos = await fetch("/api/ciclos");
    const ciclosData = await resCiclos.json();
    const ciclos = ciclosData.ciclos || [];

    // 4. Obtener la configuración completa de horarios
    const resHorarios = await fetch("/api/horarios");
    fullHorariosConfig = await resHorarios.json(); // Guardar en caché global

    // 5. Poblar el select de ciclos
    cicloSelect.innerHTML =
      '<option value="default">Horario Default (General)</option>';
    ciclos.forEach((ciclo) => {
      const option = document.createElement("option");
      option.value = ciclo;
      option.textContent = `Ciclo: ${ciclo}`;
      cicloSelect.appendChild(option);
    });

    // 6. Función para actualizar los pickers
    const actualizarPickers = (cicloKey) => {
      let config = fullHorariosConfig.default; // Empezar con default

      if (
        cicloKey !== "default" &&
        fullHorariosConfig.ciclos &&
        fullHorariosConfig.ciclos[cicloKey]
      ) {
        // Si existe config para este ciclo, usarla
        config = fullHorariosConfig.ciclos[cicloKey];
      } else if (cicloKey !== "default") {
        // Si no existe, usar default (y mostrarlo)
        config = fullHorariosConfig.default;
        console.log(`No hay horario para ${cicloKey}, mostrando 'default'.`);
      }

      // Poblar los 8 selects y 2 resúmenes
      setPickerFrom24h(config.mañana.entrada, em_hr, em_min, em_ampm);
      setPickerFrom24h(config.mañana.tolerancia, tm_hr, tm_min, tm_ampm);
      setPickerFrom24h(config.tarde.entrada, et_hr, et_min, et_ampm);
      setPickerFrom24h(config.tarde.tolerancia, tt_hr, tt_min, tt_ampm);

      const h12_em = convert24hTo12h(config.mañana.entrada);
      const h12_tm = convert24hTo12h(config.mañana.tolerancia);
      const h12_et = convert24hTo12h(config.tarde.entrada);
      const h12_tt = convert24hTo12h(config.tarde.tolerancia);

      if (summaryManana)
        summaryManana.textContent = `Entrada: ${h12_em} | Tolerancia: ${h12_tm}`;
      if (summaryTarde)
        summaryTarde.textContent = `Entrada: ${h12_et} | Tolerancia: ${h12_tt}`;
    };

    // 7. Añadir el listener al select
    cicloSelect.onchange = () => {
      actualizarPickers(cicloSelect.value);
    };

    // 8. Cargar los valores 'default' al inicio
    cicloSelect.value = "default";
    actualizarPickers("default");
  } catch (error) {
    console.error("Error al cargar horarios o ciclos:", error);
    cicloSelect.innerHTML = '<option value="">Error al cargar ciclos</option>';
  }
}

export function initUserFormEvents() {
  // 1. Botones de Día (Formulario Agregar)
  document
    .querySelectorAll("#dias-asistencia-selector .day-btn")
    .forEach((button) => {
      button.addEventListener("click", function () {
        this.classList.toggle("active");
      });
    });

  // 2. Formulario Agregar Usuario (Campos condicionales)
  const rolSelect = document.getElementById("rol");
  if (rolSelect) {
    const toggleUserFields = function () {
      const esEstudiante = rolSelect.value === "estudiante";
      const esDocente = rolSelect.value === "docente";

      const turno = document.getElementById("turno");
      const ciclo = document.getElementById("ciclo");
      const diasSelector = document.getElementById("dias-asistencia-selector");

      if (turno) turno.disabled = !esEstudiante;
      if (ciclo) ciclo.disabled = !esEstudiante;
      if (diasSelector)
        diasSelector.style.display =
          esEstudiante || esDocente ? "block" : "none";

      if (!esEstudiante) {
        if (turno) turno.value = "";
        if (ciclo) ciclo.value = "";
      }
    };
    rolSelect.onchange = toggleUserFields;
    toggleUserFields();
  }

  // 3. Forzar mayúsculas en el input de nombre (Agregar)
  const nombreInput = document.getElementById("nombre");
  if (nombreInput) {
    nombreInput.addEventListener("input", function () {
      this.value = this.value.toUpperCase();
    });
  }
  const apellidoInput = document.getElementById("apellido");
  if (apellidoInput) {
    apellidoInput.addEventListener("input", function () {
      this.value = this.value.toUpperCase();
    });
  }

  // 4. Inicializar el autocompletado (Justificar)
  initAutocomplete();
  // 5. Inicializar tabs de turno si ya existen
  if (typeof initTurnoTabs === "function") initTurnoTabs();

  // --- NUEVO: Lógica para el Modal de Edición ---
  const modal = document.getElementById("edit-user-modal");
  if (modal) {
    initPhotoEditor();
    initEditStudentDetails();
    // 6. Botones de Día (Formulario Editar)
    document
      .querySelectorAll("#edit-dias-asistencia-selector .day-btn")
      .forEach((button) => {
        button.addEventListener("click", function () {
          this.classList.toggle("active");
        });
      });

    // 7. Formulario Editar (Campos condicionales)
    const editRolSelect = document.getElementById("edit-rol");
    if (editRolSelect) {
      const toggleEditFields = function () {
        const esEstudiante = editRolSelect.value === "estudiante";
        const esDocente = editRolSelect.value === "docente";

        const turno = document.getElementById("edit-turno");
        const ciclo = document.getElementById("edit-ciclo");
        const diasSelector = document.getElementById(
          "edit-dias-asistencia-selector",
        );
        const studentDetails = document.getElementById("edit-student-details");
        if (studentDetails) {
          studentDetails.hidden = !esEstudiante;
          studentDetails.disabled = !esEstudiante;
        }

        if (turno) turno.disabled = !esEstudiante;
        if (ciclo) ciclo.disabled = !esEstudiante;
        if (diasSelector)
          diasSelector.style.display =
            esEstudiante || esDocente ? "block" : "none";

        if (!esEstudiante) {
          if (turno) turno.value = "";
          if (ciclo) ciclo.value = "";
        }
      };
      editRolSelect.onchange = toggleEditFields;
    }

    // 8. Forzar mayúsculas (Editar)
    const editNombreInput = document.getElementById("edit-nombre");
    if (editNombreInput) {
      editNombreInput.addEventListener("input", function () {
        this.value = this.value.toUpperCase();
      });
    }
    const editApellidoInput = document.getElementById("edit-apellido");
    if (editApellidoInput) {
      editApellidoInput.addEventListener("input", function () {
        this.value = this.value.toUpperCase();
      });
    }

    // 9. Botones de cerrar modal
    const closeBtn = document.getElementById("close-edit-modal");
    if (closeBtn) closeBtn.onclick = () => (modal.style.display = "none");
    window.addEventListener("click", function (event) {
      if (event.target == modal) {
        modal.style.display = "none";
      }
    });
  }
}

/**
 * Inicializa los tabs de turno (mañana/tarde) dentro de cada ciclo en el acordeón.
 */
function initTurnoTabs() {
  document.querySelectorAll(".turno-tabs").forEach((tabsContainer) => {
    const ciclo = tabsContainer.dataset.ciclo;
    const tabs = tabsContainer.querySelectorAll(".turno-tab");
    tabs.forEach((tab) => {
      tab.onclick = function () {
        // desactivar todos los tabs hermanos
        tabs.forEach((t) => t.classList.remove("active"));
        this.classList.add("active");
        const turno = this.dataset.turno;
        const content =
          tabsContainer.parentElement.querySelector(".turno-content");
        if (!content) return;
        content.querySelectorAll(".turno-panel").forEach((panel) => {
          if (panel.dataset.turno === turno) panel.style.display = "block";
          else panel.style.display = "none";
        });
      };
    });
  });
}
// --- LÓGICA DE EXPORTACIÓN (UI) ---

let bulkCardSelection = new Set();

function initExportUI() {
  const directory = document.getElementById("export-directory-list");
  const selectedList = document.getElementById("export-selected-list");
  const search = document.getElementById("export-student-search");
  const btnClear = document.getElementById("export-clear-selection");
  const btnPdf = document.getElementById("btn-descargar-pdf");
  const btnZip = document.getElementById("btn-descargar-zip");

  if (!directory || !selectedList || !search || !btnPdf || !btnZip) return;

  const students = allUserOptions.filter(
    (user) => user.rol === "estudiante" && user.ciclo,
  );

  const validCodes = new Set(students.map((user) => user.codigo));
  bulkCardSelection = new Set(
    [...bulkCardSelection].filter((codigo) => validCodes.has(codigo)),
  );

  const normalize = (value) =>
    String(value || "")
      .normalize("NFD")
      .replace(/[\\u0300-\\u036f]/g, "")
      .toLowerCase()
      .trim();

  const fullName = (user) => getFullNameClient(user);
  const cycleKey = (value) => String(value || "SIN CICLO").trim();

  const byCycle = new Map();
  students.forEach((student) => {
    const ciclo = cycleKey(student.ciclo);
    if (!byCycle.has(ciclo)) byCycle.set(ciclo, []);
    byCycle.get(ciclo).push(student);
  });

  const cycles = [...byCycle.keys()].sort((a, b) =>
    a.localeCompare(b, "es", { numeric: true }),
  );

  for (const list of byCycle.values()) {
    list.sort((a, b) =>
      fullName(a).localeCompare(fullName(b), "es", { sensitivity: "base" }),
    );
  }

  function selectedStudents() {
    return students.filter((student) => bulkCardSelection.has(student.codigo));
  }

  function makeButton(label, icon, className, handler, ariaLabel = label) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.setAttribute("aria-label", ariaLabel);
    button.innerHTML = `<i class="bi ${icon}" aria-hidden="true"></i><span>${label}</span>`;
    button.addEventListener("click", handler);
    return button;
  }

  function renderDirectory() {
    const query = normalize(search.value);
    directory.replaceChildren();

    let visibleStudents = 0;
    let visibleCycles = 0;

    for (const ciclo of cycles) {
      const cicloStudents = byCycle.get(ciclo);
      const matches = cicloStudents.filter((student) => {
        if (!query) return true;
        return normalize(
          `${student.codigo} ${fullName(student)} ${student.turno || ""}`,
        ).includes(query);
      });

      if (!matches.length) continue;
      visibleCycles++;
      visibleStudents += matches.length;

      const item = document.createElement("section");
      item.className = "export-cycle-item";

      const header = document.createElement("div");
      header.className = "export-cycle-header";

      const title = document.createElement("div");
      title.className = "export-cycle-title";
      const heading = document.createElement("strong");
      heading.textContent = ciclo;
      const meta = document.createElement("span");
      meta.textContent = `${matches.length} alumno${matches.length === 1 ? "" : "s"}`;
      title.append(heading, meta);

      const addAll = makeButton(
        "Añadir a todos",
        "bi-plus-circle",
        "export-add-all",
        () => {
          matches.forEach((student) => bulkCardSelection.add(student.codigo));
          render();
        },
        `Añadir todos los alumnos visibles de ${ciclo}`,
      );

      const selectedInCycle = cicloStudents.filter((student) =>
        bulkCardSelection.has(student.codigo),
      ).length;
      if (selectedInCycle === cicloStudents.length && cicloStudents.length) {
        addAll.classList.add("is-complete");
        addAll.querySelector("span").textContent = "Todos añadidos";
      }

      header.append(title, addAll);

      const list = document.createElement("ul");
      list.className = "export-student-list";

      matches.forEach((student) => {
        const row = document.createElement("li");
        row.className = "export-student-row";
        row.dataset.code = student.codigo;

        const identity = document.createElement("div");
        identity.className = "export-student-identity";

        const name = document.createElement("strong");
        name.textContent = fullName(student);
        const details = document.createElement("span");
        details.textContent = [student.codigo, student.turno].filter(Boolean).join(" · ");
        identity.append(name, details);

        const selected = bulkCardSelection.has(student.codigo);
        const add = document.createElement("button");
        add.type = "button";
        add.className = `export-student-add${selected ? " is-selected" : ""}`;
        add.setAttribute(
          "aria-label",
          selected ? `Quitar a ${fullName(student)}` : `Añadir a ${fullName(student)}`,
        );
        add.title = selected ? "Quitar de la selección" : "Añadir a la selección";
        add.innerHTML = selected
          ? '<i class="bi bi-check-lg" aria-hidden="true"></i>'
          : '<i class="bi bi-plus-lg" aria-hidden="true"></i>';
        add.addEventListener("click", () => {
          if (bulkCardSelection.has(student.codigo))
            bulkCardSelection.delete(student.codigo);
          else bulkCardSelection.add(student.codigo);
          render();
        });

        row.append(identity, add);
        list.append(row);
      });

      item.append(header, list);
      directory.append(item);
    }

    const status = document.getElementById("export-directory-status");
    if (status) {
      status.textContent = query
        ? `${visibleStudents} coincidencia${visibleStudents === 1 ? "" : "s"} en ${visibleCycles} ciclo${visibleCycles === 1 ? "" : "s"}.`
        : `${students.length} alumnos disponibles en ${cycles.length} ciclos.`;
    }

    if (!visibleStudents) {
      const empty = document.createElement("div");
      empty.className = "export-empty-state compact";
      empty.innerHTML = '<i class="bi bi-search"></i><strong>No encontramos alumnos</strong><span>Prueba con otro nombre, apellido o código.</span>';
      directory.append(empty);
    }
  }

  function renderSelected() {
    selectedList.replaceChildren();
    const selected = selectedStudents();

    const count = document.getElementById("export-selected-count");
    const countLabel = document.getElementById("export-selection-counter");
    const status = document.getElementById("export-selected-status");
    const pdfLabel = document.getElementById("pdf-count-label");
    const zipLabel = document.getElementById("zip-count-label");

    if (count) count.textContent = String(selected.length);
    if (countLabel) countLabel.classList.toggle("has-selection", selected.length > 0);
    if (status)
      status.textContent = selected.length
        ? `${selected.length} carnet${selected.length === 1 ? "" : "s"} listos para imprimir.`
        : "Aún no has seleccionado alumnos.";
    if (pdfLabel) pdfLabel.textContent = `${selected.length} carnet${selected.length === 1 ? "" : "s"}`;
    if (zipLabel) zipLabel.textContent = `${selected.length} imagen${selected.length === 1 ? "" : "es"}`;

    btnPdf.disabled = selected.length === 0;
    btnZip.disabled = selected.length === 0;
    btnClear.disabled = selected.length === 0;

    if (!selected.length) {
      const empty = document.createElement("div");
      empty.className = "export-empty-state";
      empty.innerHTML = '<i class="bi bi-person-check"></i><strong>Ningún carnet seleccionado</strong><span>Usa + en un alumno o «Añadir a todos» en un ciclo.</span>';
      selectedList.append(empty);
      return;
    }

    const selectedByCycle = new Map();
    selected.forEach((student) => {
      const ciclo = cycleKey(student.ciclo);
      if (!selectedByCycle.has(ciclo)) selectedByCycle.set(ciclo, []);
      selectedByCycle.get(ciclo).push(student);
    });

    [...selectedByCycle.keys()]
      .sort((a, b) => a.localeCompare(b, "es", { numeric: true }))
      .forEach((ciclo) => {
        const group = document.createElement("section");
        group.className = "export-selected-cycle";

        const heading = document.createElement("h5");
        heading.innerHTML = `<span>${ciclo}</span><small>${selectedByCycle.get(ciclo).length}</small>`;
        group.append(heading);

        const list = document.createElement("ul");
        list.className = "export-selected-students";

        selectedByCycle.get(ciclo).forEach((student) => {
          const row = document.createElement("li");
          row.className = "export-selected-student";

          const identity = document.createElement("div");
          identity.className = "export-student-identity";
          const name = document.createElement("strong");
          name.textContent = fullName(student);
          const details = document.createElement("span");
          details.textContent = [student.codigo, student.turno].filter(Boolean).join(" · ");
          identity.append(name, details);

          const remove = makeButton(
            "Quitar",
            "bi-x-lg",
            "export-student-remove",
            () => {
              bulkCardSelection.delete(student.codigo);
              render();
            },
            `Quitar a ${fullName(student)} de la selección`,
          );

          row.append(identity, remove);
          list.append(row);
        });

        group.append(list);
        selectedList.append(group);
      });
  }

  function render() {
    renderDirectory();
    renderSelected();
  }

  search.oninput = renderDirectory;
  btnClear.onclick = () => {
    bulkCardSelection.clear();
    render();
  };

  btnPdf.onclick = () => procesarDescarga("pdf");
  btnZip.onclick = () => procesarDescarga("zip");

  render();
}

// ==========================================
// FASE 2: LÓGICA DE EXPORTACIÓN MASIVA
// ==========================================

/**
 * Función principal que orquesta la descarga.
 */
async function procesarDescarga(tipo) {
  const btn =
    tipo === "pdf"
      ? document.getElementById("btn-descargar-pdf")
      : document.getElementById("btn-descargar-zip");
  if (!btn || btn.disabled) return;

  const usuariosAProcesar = allUserOptions
    .filter(
      (user) =>
        user.rol === "estudiante" && bulkCardSelection.has(user.codigo),
    )
    .sort((a, b) => {
      const ciclo = String(a.ciclo || "").localeCompare(
        String(b.ciclo || ""),
        "es",
        { numeric: true },
      );
      if (ciclo) return ciclo;
      return getFullNameClient(a).localeCompare(getFullNameClient(b), "es", {
        sensitivity: "base",
      });
    });

  if (usuariosAProcesar.length === 0) {
    alert("Selecciona al menos un alumno para exportar.");
    return;
  }

  document.getElementById("export-progress-area").style.display = "block";
  bloquearBotonesExport(true);

  try {
    actualizarProgreso(0, "Cargando recursos...");
    const logoImg = await loadCardLogo();

    let zip = null;
    let pdfDoc = null;

    if (tipo === "zip") {
      // @ts-ignore
      zip = new JSZip();
    } else {
      // @ts-ignore
      const { jsPDF } = window.jspdf;
      pdfDoc = new jsPDF({ unit: "mm", format: "a4" });
    }

    const pageW_mm = 210;
    const pageH_mm = 297;
    const cardW_mm = 57;
    const cardH_mm = Number(((cardW_mm * 85.6) / 54).toFixed(2));
    const gapX = 7;
    const gapY = 6;
    const marginX = (pageW_mm - (3 * cardW_mm + 2 * gapX)) / 2;
    const marginY = (pageH_mm - (3 * cardH_mm + 2 * gapY)) / 2;
    let col = 0,
      row = 0;

    const canvasTemp = document.createElement("canvas");
    const resolution = tipo === "pdf" ? 3 : 1;
    canvasTemp.width = CARD_WIDTH * resolution;
    canvasTemp.height = CARD_HEIGHT * resolution;

    const total = usuariosAProcesar.length;

    for (let i = 0; i < total; i++) {
      const usuario = usuariosAProcesar[i];

      if (i % 5 === 0) {
        actualizarProgreso(
          Math.round((i / total) * 100),
          `Procesando: ${usuario.nombre} (${i + 1}/${total})`,
        );
        await new Promise((r) => setTimeout(r, 0));
      }

      drawCard(canvasTemp, usuario, logoImg, await loadPortrait(usuario));
      const imgData = canvasTemp.toDataURL("image/png");

      if (tipo === "zip") {
        const cleanName = getFullNameClient(usuario).replace(
          /[^a-z0-9 ]/gi,
          "_",
        );
        const fileName = `${usuario.codigo} - ${cleanName}.png`;
        zip.file(fileName, imgData.split(",")[1], { base64: true });
      } else {
        const xPos = marginX + col * (cardW_mm + gapX);
        const yPos = marginY + row * (cardH_mm + gapY);

        pdfDoc.addImage(
          imgData,
          "PNG",
          xPos,
          yPos,
          cardW_mm,
          cardH_mm,
          undefined,
          "FAST",
        );

        col++;
        if (col >= 3) {
          col = 0;
          row++;
          if (row >= 3 && i < total - 1) {
            pdfDoc.addPage();
            col = 0;
            row = 0;
          }
        }
      }
    }

    actualizarProgreso(95, "Generando archivo final...");

    const timestamp = new Date().toISOString().slice(0, 10);
    const nombreArchivoBase = `Carnets_Seleccion_${usuariosAProcesar.length}_${timestamp}`;

    if (tipo === "zip") {
      const content = await zip.generateAsync({ type: "blob" });
      downloadBlob(content, `${nombreArchivoBase}.zip`);
    } else {
      pdfDoc.save(`${nombreArchivoBase}.pdf`);
    }

    actualizarProgreso(100, "¡Listo!");
    setTimeout(() => {
      document.getElementById("export-progress-area").style.display = "none";
      bloquearBotonesExport(false);
    }, 2000);
  } catch (err) {
    console.error(err);
    alert("Error: " + err.message);
    bloquearBotonesExport(false);
    document.getElementById("export-progress-area").style.display = "none";
  }
}

// ==========================================
// FASE 2: LÓGICA DE EXPORTACIÓN MASIVA
// ==========================================

/**
 * Función principal que orquesta la descarga.
 */
async function procesarDescarga(tipo) {
  const btn =
    tipo === "pdf"
      ? document.getElementById("btn-descargar-pdf")
      : document.getElementById("btn-descargar-zip");
  if (!btn || btn.disabled) return;

  // 1. Obtener filtros del botón
  const grupo = btn.dataset.filtroGrupo;
  const turno = btn.dataset.filtroTurno; // Puede ser "" (todos)

  // 2. Filtrar usuarios (Lógica actualizada)
  let usuariosAProcesar = [];
  if (grupo === "docentes") {
    usuariosAProcesar = allUserOptions.filter((u) => u.rol === "docente");
  } else {
    usuariosAProcesar = allUserOptions.filter((u) => {
      const esDelCiclo = u.rol === "estudiante" && u.ciclo === grupo;
      const coincideTurno = turno ? u.turno === turno : true;
      return esDelCiclo && coincideTurno;
    });
  }

  // Ordenar alfabéticamente para que el PDF salga ordenado
  usuariosAProcesar.sort((a, b) => {
    const nameA = `${a.apellido} ${a.nombre}`;
    const nameB = `${b.apellido} ${b.nombre}`;
    return nameA.localeCompare(nameB);
  });

  if (usuariosAProcesar.length === 0) {
    alert("No hay usuarios para exportar.");
    return;
  }

  // 3. Preparar UI
  document.getElementById("export-progress-area").style.display = "block";
  bloquearBotonesExport(true);

  try {
    // 4. Cargar recursos previos (Logo) una sola vez
    actualizarProgreso(0, "Cargando recursos...");
    const logoImg = await loadCardLogo();

    // 5. Inicializar contenedores
    let zip = null;
    let pdfDoc = null;

    if (tipo === "zip") {
      // @ts-ignore
      zip = new JSZip();
    } else {
      // @ts-ignore
      const { jsPDF } = window.jspdf;
      pdfDoc = new jsPDF({ unit: "mm", format: "a4" });
    }

    // Configuración PDF (A4: 210x297 mm, 3x3 = 9 carnets por hoja, relación 54:85.6)
    const pageW_mm = 210;
    const pageH_mm = 297;
    const cardW_mm = 57;
    const cardH_mm = Number(((cardW_mm * 85.6) / 54).toFixed(2));
    const gapX = 7;
    const gapY = 6;
    const marginX = (pageW_mm - (3 * cardW_mm + 2 * gapX)) / 2;
    const marginY = (pageH_mm - (3 * cardH_mm + 2 * gapY)) / 2;
    let col = 0,
      row = 0;

    // Canvas temporal
    const canvasTemp = document.createElement("canvas");
    const resolution = tipo === "pdf" ? 3 : 1;
    canvasTemp.width = CARD_WIDTH * resolution;
    canvasTemp.height = CARD_HEIGHT * resolution;

    // 6. Bucle de Generación
    const total = usuariosAProcesar.length;

    for (let i = 0; i < total; i++) {
      const usuario = usuariosAProcesar[i];

      // Actualizar UI
      if (i % 5 === 0) {
        actualizarProgreso(
          Math.round((i / total) * 100),
          `Procesando: ${usuario.nombre} (${i + 1}/${total})`,
        );
        await new Promise((r) => setTimeout(r, 0));
      }

      // Dibujar
      drawCard(canvasTemp, usuario, logoImg, await loadPortrait(usuario));
      const imgData = canvasTemp.toDataURL("image/png");

      if (tipo === "zip") {
        const cleanName = getFullNameClient(usuario).replace(
          /[^a-z0-9 ]/gi,
          "_",
        );
        // Incluimos el turno en el nombre del archivo si se descargan todos
        const sufijo = !turno && usuario.turno ? `_${usuario.turno}` : "";
        const fileName = `${usuario.codigo} - ${cleanName}${sufijo}.png`;
        zip.file(fileName, imgData.split(",")[1], { base64: true });
      } else {
        const xPos = marginX + col * (cardW_mm + gapX);
        const yPos = marginY + row * (cardH_mm + gapY);

        pdfDoc.addImage(imgData, "PNG", xPos, yPos, cardW_mm, cardH_mm, undefined, "FAST");

        col++;
        if (col >= 3) {
          col = 0;
          row++;
          if (row >= 3) {
            if (i < total - 1) {
              pdfDoc.addPage();
              col = 0;
              row = 0;
            }
          }
        }
      }
    }

    // 7. Finalizar
    actualizarProgreso(95, "Generando archivo final...");

    const timestamp = new Date().toISOString().slice(0, 10);
    // Ajuste de nombre para reflejar si son todos
    const nombreTurno = turno ? turno : "Todos";
    const nombreGrupo =
      grupo === "docentes" ? "Docentes" : `Ciclo_${grupo}_${nombreTurno}`;
    const nombreArchivoBase = `Carnets_${nombreGrupo}_${timestamp}`;

    if (tipo === "zip") {
      const content = await zip.generateAsync({ type: "blob" });
      downloadBlob(content, `${nombreArchivoBase}.zip`);
    } else {
      pdfDoc.save(`${nombreArchivoBase}.pdf`);
    }

    actualizarProgreso(100, "¡Listo!");
    setTimeout(() => {
      document.getElementById("export-progress-area").style.display = "none";
      bloquearBotonesExport(false);
    }, 2000);
  } catch (err) {
    console.error(err);
    alert("Error: " + err.message);
    bloquearBotonesExport(false);
    document.getElementById("export-progress-area").style.display = "none";
  }
}

// --- HELPERS PARA EL PROCESO ---

function bloquearBotonesExport(estado) {
  document.getElementById("btn-descargar-pdf").disabled = estado;
  document.getElementById("btn-descargar-zip").disabled = estado;
}

function actualizarProgreso(porcentaje, texto) {
  const bar = document.getElementById("export-progress-bar");
  const txt = document.getElementById("export-status-msg");
  const pct = document.getElementById("export-percent");
  if (bar) bar.style.width = `${porcentaje}%`;
  if (txt) txt.textContent = texto;
  if (pct) pct.textContent = `${porcentaje}%`;
}

function cargarImagenPromesa(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "Anonymous";
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(new Error(`Error imagen: ${src}`));
    img.src = src;
  });
}

function downloadBlob(blob, filename) {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  window.URL.revokeObjectURL(url);
  document.body.removeChild(a);
}

/**
 * Lógica pura de dibujo
 */
function loadPortrait(user) {
  return user.foto ? cargarImagenPromesa(user.foto).catch(() => null) : null;
}
const CARD_WIDTH = 320;
const CARD_HEIGHT = 480;
let cardLogo;
function loadCardLogo() {
  cardLogo ??= cargarImagenPromesa("/img/logo-examen.png").catch(() => {
    cardLogo = null;
    return null;
  });
  return cardLogo;
}

function drawCard(canvas, user, logo, photo) {
  const ctx = canvas.getContext("2d");
  const scale = canvas.width / CARD_WIDTH;
  ctx.save();
  try {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const navy = "#102c50";
    const ink = "#0f172a";
    const slate = "#475569";
    const rule = "#cbd5e1";
    function block(x, y, w, h, color) {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
    }
    function strokePill(x, y, w, h, r, strokeColor, lineWidth = 1.2) {
      ctx.save();
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, r);
      else ctx.rect(x, y, w, h);
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
      ctx.restore();
    }
    function text(value, x, y, font, color, width, align = "left") {
      ctx.fillStyle = color;
      ctx.font = font;
      ctx.textAlign = align;
      ctx.textBaseline = "middle";
      ctx.fillText(value, x, y, width);
    }

    // Fondo blanco limpio en toda la tarjeta para impresión nítida en color o blanco y negro.
    block(0, 0, CARD_WIDTH, CARD_HEIGHT, "#ffffff");
    if (logo) ctx.drawImage(logo, 18, 14, 132, 132 * logo.naturalHeight / logo.naturalWidth);
    else text("INGEMAT", 20, 43, "bold 24px Arial", navy, 140);
    text("CARNET", 300, 35, "bold 14px Arial", navy, 112, "right");
    text("ACADÉMICO", 300, 53, "11.5px Arial", slate, 112, "right");

    block(18, 84, 284, 1, rule);
    block(18, 83, 52, 3, "#ce323b");

    const teacher = user.rol === "docente";
    const roleLabel = teacher ? "DOCENTE" : "ESTUDIANTE";
    strokePill(20, 102, teacher ? 76 : 96, 22, 11, navy, 1.2);
    text(roleLabel, teacher ? 58 : 68, 113, "bold 10.5px Arial", navy, 88, "center");
    if (photo) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(268, 132, 28, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.clip();
      ctx.drawImage(photo, 240, 104, 56, 56);
      ctx.restore();
      ctx.save();
      ctx.beginPath();
      ctx.arc(268, 132, 28.5, 0, Math.PI * 2);
      ctx.strokeStyle = navy;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
    const surname = (user.apellido || "").toUpperCase();
    const names = (user.nombre || "").toUpperCase();
    // Reserve the entire width below the portrait for compound surnames.
    text(surname || names, 20, 182, "bold 25px Arial", ink, 280);
    text(surname ? names : "", 20, 215, "bold 18px Arial", "#334155", 280);

    block(18, 244, 284, 1, rule);
    block(18, 314, 284, 1, rule);
    text(teacher ? "CARGO" : "CICLO", 20, 265, "bold 10.5px Arial", slate, 175);
    text(teacher ? "Docente" : user.ciclo || "—", 20, 291, "bold 17px Arial", ink, teacher ? 280 : 168);
    if (!teacher) {
      block(203, 256, 1, 46, rule);
      text("TURNO", 219, 265, "bold 10.5px Arial", slate, 82);
      text(user.turno || "—", 219, 291, "bold 17px Arial", ink, 82);
    }

    text("CÓDIGO DE IDENTIFICACIÓN", 160, 340, "bold 10.5px Arial", slate, 280, "center");
    const barcode = {};
    JsBarcode(barcode, user.codigo, { format: "CODE128", displayValue: false });
    const bits = barcode.encodings.map(part => part.data).join("");
    // Keep quiet zones of at least ten modules and align bars to output pixels.
    const module = Math.min(3 * scale, Math.floor(296 * scale / (bits.length + 20))) || 296 * scale / (bits.length + 20);
    const start = Math.round((canvas.width - bits.length * module) / 2);
    for (const run of bits.matchAll(/1+/g)) {
      const left = Math.round(start + run.index * module);
      const right = Math.round(start + (run.index + run[0].length) * module);
      block(left / scale, 358, (right - left) / scale, 64, "#000000");
    }
    text(user.codigo, 160, 447, "bold 18px monospace", ink, 282, "center");
    // An opaque, explicit trim outline is identical for every card in a reused canvas.
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, CARD_WIDTH - 1, CARD_HEIGHT - 1);
  } finally {
    ctx.restore();
  }
}

export async function generarCarnetBase64(usuario) {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  drawCard(canvas, usuario, await loadCardLogo(), await loadPortrait(usuario));
  return canvas.toDataURL("image/png");
}
