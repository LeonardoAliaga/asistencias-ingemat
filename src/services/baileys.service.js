const { fork } = require("node:child_process");
const { EventEmitter } = require("node:events");
const path = require("node:path");
const fs = require("node:fs");
const config = require("../config");
const BAILEYS_VERSION =
  require("../../package.json").optionalDependencies?.["@whiskeysockets/baileys"] || "unknown";
const { GROUP_ID, isPhone, readAttachment } = require("../whatsapp/media.cjs");
const REVIEW_NOTE =
  "WhatsApp no está disponible. Revisa el paquete Baileys y su versión. La aplicación sigue funcionando y los avisos pendientes se conservan.";
function createBaileysService({
  spawn = fork,
  workerPath = path.join(__dirname, "../whatsapp/baileys-worker.cjs"),
  authDir = path.join(config.dataDir, "whatsapp"),
  mediaDir = path.join(config.dataDir, "whatsapp", "reports"),
  mediaTimeoutMs = 90000,
  timeoutMs = 25000,
  bootMs = 30000,
  watchdogMs = 45000,
  tickMs = 5000,
} = {}) {
  const events = new EventEmitter();
  let child = null,
    generation = 0,
    sequence = 0,
    bootTimer,
    watchTimer,
    lastBeat = 0;
  let snapshot = {
    state: "idle",
    needsPackageReview: false,
    code: "",
    note: "Conecta WhatsApp y vincula tu teléfono antes de activar los avisos.",
  };
  let qr = null,
    resetting = false,
    restartAfterExit = false;
  const pending = new Map();
  const status = () => ({
    ...snapshot,
    connected: snapshot.state === "connected",
    version: BAILEYS_VERSION,
    qrAvailable: !!qr && qr.expiresAt > Date.now(),
    qrExpiresAt: qr?.expiresAt || null,
  });
  function unavailable(code, unknown = false, providerStatus = null) {
    return Object.assign(new Error(REVIEW_NOTE), {
      code,
      deliveryUnknown: unknown,
      notSent: !unknown,
      providerStatus: Number.isInteger(providerStatus) && providerStatus >= 100 && providerStatus <= 599
        ? providerStatus : null,
    });
  }
  function detach(code = "BAILEYS_STOPPED") {
    clearTimeout(bootTimer);
    clearInterval(watchTimer);
    qr = null;
    const previous = child;
    child = null;
    generation++;
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(unavailable(code, true));
    }
    pending.clear();
    if (previous) {
      try {
        previous.kill();
      } catch {}
    }
    return previous;
  }
  function fault(code, causeCode = "") {
    detach(code);
    snapshot = {
      state: "error",
      needsPackageReview: true,
      code,
      note: REVIEW_NOTE,
    };
    // Nunca registrar contenido del mensaje, números, grupos ni credenciales.
    console.error("[WhatsApp] Fallo del servicio Baileys", {
      code,
      ...(causeCode ? { causeCode } : {}),
    });
  }
  function connect() {
    if (resetting) return status();
    if (child && snapshot.state === "pairing" && !status().qrAvailable) {
      const previous = stop();
      if (previous && previous.exitCode == null) {
        if (!restartAfterExit) {
          restartAfterExit = true;
          const restart = () => {
            restartAfterExit = false;
            connect();
          };
          previous.once("exit", restart);
          const forceKill = setTimeout(() => {
            try { previous.kill("SIGKILL"); } catch {}
          }, 2000);
          forceKill.unref?.();
        }
        return status();
      }
    }
    if (child) return status();
    const token = ++generation;
    snapshot = {
      state: "starting",
      needsPackageReview: false,
      code: "",
      note: "Iniciando el componente aislado de WhatsApp…",
    };
    qr = null;
    try {
      child = spawn(workerPath, [], {
        env: {
          ...Object.fromEntries(
            Object.entries(process.env).filter(([key]) =>
              [
                "path",
                "systemroot",
                "windir",
                "temp",
                "tmp",
                "tmpdir",
                "home",
                "userprofile",
                "localappdata",
                "appdata",
                "lang",
                "lc_all",
                "tz",
                "http_proxy",
                "https_proxy",
                "no_proxy",
                "node_env",
                "node_extra_ca_certs",
                "ssl_cert_file",
                "ssl_cert_dir",
              ].includes(key.toLowerCase()),
            ),
          ),
          INGEMAT_WA_AUTH_DIR: authDir,
          INGEMAT_WA_MEDIA_DIR: mediaDir,
        },
        execArgv: ["--max-old-space-size=256"],
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        windowsHide: true,
      });
      const current = child;
      lastBeat = Date.now();
      bootTimer = setTimeout(() => {
        if (generation === token) fault("BAILEYS_BOOT_TIMEOUT");
      }, bootMs);
      bootTimer.unref?.();
      watchTimer = setInterval(() => {
        if (generation === token && Date.now() - lastBeat > watchdogMs)
          fault("BAILEYS_UNRESPONSIVE");
      }, tickMs);
      watchTimer.unref?.();
      current.on("error", (error) => {
        if (generation === token)
          fault("BAILEYS_PROCESS_ERROR",
            /^[A-Z0-9_]{1,40}$/.test(String(error?.code || "")) ? error.code : "");
      });
      current.on("exit", (exitCode, signal) => {
        if (generation === token)
          fault("BAILEYS_PROCESS_EXIT",
            Number.isInteger(exitCode) ? "EXIT_" + exitCode
              : signal === "SIGTERM" ? "SIGTERM" : "");
      });
      current.on("disconnect", () => {
        if (generation === token) fault("BAILEYS_IPC_CLOSED");
      });
      current.on("message", (message) => {
        if (generation !== token || !message || typeof message !== "object")
          return;
        try {
          if (message.type === "heartbeat") {
            lastBeat = Date.now();
            return;
          }
          if (message.type === "fault") {
            fault(
              /^[A-Z0-9_]{1,60}$/.test(message.code)
                ? message.code
                : "BAILEYS_WORKER_ERROR",
              /^[A-Z0-9_]{1,40}$/.test(String(message.reason || ""))
                ? message.reason : "",
            );
            return;
          }
          if (
            message.type === "state" &&
            [
              "connecting",
              "pairing",
              "connected",
              "reconnecting",
              "logged_out",
            ].includes(message.state)
          ) {
            clearTimeout(bootTimer);
            if (message.state !== "pairing") qr = null;
            const warning = ["reconnecting", "logged_out"].includes(
              message.state,
            );
            snapshot = {
              state: message.state,
              needsPackageReview: warning,
              code: warning ? "BAILEYS_CONNECTION_CLOSED" : "",
              note: warning
                ? REVIEW_NOTE
                : message.state === "connected"
                  ? "WhatsApp conectado. Los envíos dependen de la activación de avisos."
                  : message.state === "pairing"
                    ? "En tu teléfono abre WhatsApp → Dispositivos vinculados → Vincular un dispositivo."
                    : "Conectando con WhatsApp…",
            };
          } else if (
            message.type === "qr" &&
            typeof message.dataUrl === "string" &&
            message.dataUrl.startsWith("data:image/png;base64,") &&
            message.dataUrl.length < 200000
          ) {
            qr = { dataUrl: message.dataUrl, expiresAt: Date.now() + 60000 };
          } else if (message.type === "result") {
            const entry = pending.get(message.id);
            if (!entry) return;
            pending.delete(message.id);
            clearTimeout(entry.timer);
            if (entry.operation === "groups") {
              if (message.ok && Array.isArray(message.groups))
                entry.resolve(
                  message.groups
                    .slice(0, 1000)
                    .filter(
                      (g) =>
                        GROUP_ID.test(g.id) && typeof g.subject === "string",
                    )
                    .map((g) => ({
                      id: g.id,
                      subject: g.subject.slice(0, 256),
                      size: Number(g.size) || 0,
                    })),
                );
              else entry.reject(unavailable("BAILEYS_GROUPS_ERROR"));
            } else if (message.ok && message.messageId === entry.messageId)
              entry.resolve(message.messageId);
            else
              entry.reject(
                unavailable(
                  message.invalidMessage
                    ? "BAILEYS_INVALID_MESSAGE"
                    : "BAILEYS_SEND_ERROR",
                  message.notSent !== true,
                  message.providerStatus,
                ),
              );
          } else if (
            message.type === "delivery" &&
            typeof message.messageId === "string" &&
            ["sent", "delivered", "read", "failed"].includes(message.status)
          ) {
            events.emit("delivery", {
              id: message.messageId,
              status: message.status,
            });
          }
        } catch {
          fault("BAILEYS_EVENT_ERROR");
        }
      });
    } catch {
      fault("BAILEYS_SPAWN_ERROR");
    }
    return status();
  }
  function sendText(recipient, text, messageId) {
    if (!child || snapshot.state !== "connected")
      return Promise.reject(unavailable("BAILEYS_OFFLINE"));
    if (
      (!isPhone(recipient) && !GROUP_ID.test(recipient)) ||
      typeof text !== "string" ||
      !text.trim() ||
      text.length > 6000 ||
      !/^[A-Z0-9]{16,64}$/.test(messageId)
    )
      return Promise.reject(unavailable("BAILEYS_INVALID_MESSAGE"));
    return dispatch({ type: "send", recipient, text, messageId }, timeoutMs);
  }
  function sendMedia(recipient, caption, messageId, attachment) {
    if (!child || snapshot.state !== "connected")
      return Promise.reject(unavailable("BAILEYS_OFFLINE"));
    try {
      if (
        (!isPhone(recipient) && !GROUP_ID.test(recipient)) ||
        typeof caption !== "string" ||
        caption.length > 2000 ||
        !/^[A-Z0-9]{16,64}$/.test(messageId)
      )
        throw new Error();
      readAttachment(mediaDir, attachment);
    } catch {
      return Promise.reject(unavailable("BAILEYS_INVALID_MESSAGE"));
    }
    return dispatch(
      { type: "send", recipient, text: caption, messageId, attachment },
      mediaTimeoutMs,
    );
  }
  function listGroups() {
    if (!child || snapshot.state !== "connected")
      return Promise.reject(unavailable("BAILEYS_OFFLINE"));
    return dispatch({ type: "list_groups" }, timeoutMs, "groups");
  }
  function dispatch(command, deadline, operation = "send") {
    const current = child,
      token = generation,
      id = String(++sequence);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (generation === token) fault("BAILEYS_SEND_TIMEOUT");
      }, deadline);
      timer.unref?.();
      pending.set(id, {
        resolve,
        reject,
        timer,
        messageId: command.messageId,
        operation,
      });
      try {
        current.send({ ...command, id }, (error) => {
          if (error && generation === token) fault("BAILEYS_IPC_ERROR");
        });
      } catch {
        fault("BAILEYS_IPC_ERROR");
      }
    });
  }
  function stop() {
    const previous = detach();
    snapshot = {
      state: "stopped",
      needsPackageReview: false,
      code: "",
      note: "Conexión detenida. La sesión se conserva para volver a conectar.",
    };
    return previous;
  }
  async function reset() {
    if (resetting) return status();
    resetting = true;
    const previous = stop();
    snapshot = {
      state: "resetting",
      needsPackageReview: false,
      code: "",
      note: "Cerrando la sesión local antes de volver a vincular…",
    };
    if (previous && previous.exitCode == null)
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          try {
            previous.kill("SIGKILL");
          } catch {}
          resolve();
        }, 2000);
        previous.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    try {
      for (const suffix of ["", "-wal", "-shm"])
        fs.rmSync(path.join(authDir, "baileys-auth.db" + suffix), {
          force: true,
        });
      snapshot = {
        state: "stopped",
        needsPackageReview: false,
        code: "",
        note: "Sesión local retirada. Pulsa Conectar para vincular el teléfono.",
      };
    } catch {
      fault("BAILEYS_SESSION_RESET_ERROR");
    } finally {
      resetting = false;
    }
    return status();
  }
  function getQR() {
    return status().qrAvailable ? { ...qr } : null;
  }
  return {
    status,
    connect,
    stop,
    reset,
    sendText,
    sendMedia,
    listGroups,
    getQR,
    onDelivery: (callback) => events.on("delivery", callback),
  };
}
const service = createBaileysService();
module.exports = { ...service, createBaileysService, REVIEW_NOTE };
