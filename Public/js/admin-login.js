      document.getElementById("login-form").onsubmit = async function (e) {
        e.preventDefault();
        const button = this.querySelector('button[type="submit"]'),
          message = document.getElementById("msg");
        button.disabled = true;
        button.textContent = "Ingresando…";
        message.hidden = true;
        try {
          const res = await fetch("/admin/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              username: document.getElementById("username").value,
              password: document.getElementById("password").value,
            }),
          });
          const data = await res.json();
          if (!res.ok || !data.exito)
            throw new Error(data.mensaje || "No se pudo iniciar sesión.");
          const openReception =
            new URLSearchParams(window.location.search).get("destino") ===
              "recepcion" && !data.mustChangePassword;
          window.location.assign(
            openReception
              ? "/" + (window.location.hash || "#asistencia")
              : "/admin",
          );
        } catch (error) {
          message.textContent = error.message;
          message.hidden = false;
          button.disabled = false;
          button.textContent = "Iniciar sesión";
        }
      };
