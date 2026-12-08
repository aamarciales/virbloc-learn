function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function renderAdmin(root, { t, request, canSponsor, showInvitations }) {
  const english = t("en", "es") === "en";
  const locale = english ? "en" : "es";
  const regions = new Intl.DisplayNames([locale], { type: "region" });
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const pageSize = 12;
  let offset = 0,
    search = "",
    requestId = 0;
  const title = (position) =>
    position
      ? t(...position.title) +
        " · " +
        t("Exercise ", "Ejercicio ") +
        position.step
      : "";
  const actionLabels = {
    visit: ["Opened the course", "Abrió el curso"],
    lesson: ["Opened an exercise", "Abrió un ejercicio"],
    notes: ["Read notes", "Consultó apuntes"],
    hint: ["Opened a hint", "Abrió una pista"],
    video: ["Opened the video", "Abrió el video"],
    run: ["Ran code", "Ejecutó código"],
    miss: ["Incorrect check", "Intento incorrecto"],
    pass: ["Passed a check", "Respuesta correcta"],
    tutor: ["Asked the tutor", "Consultó al tutor"],
  };
  function duration(ms) {
    if (!ms) return t("No time recorded", "Sin tiempo registrado");
    if (ms < 60000) return t("Less than 1 min", "Menos de 1 min");
    const minutes = Math.floor(ms / 60000);
    return minutes < 60
      ? minutes + " min"
      : Math.floor(minutes / 60) + " h " + (minutes % 60) + " min";
  }
  function button(text, click, style) {
    const b = element("button", text, style);
    b.type = "button";
    b.onclick = click;
    return b;
  }
  function line(parent, text) {
    if (text) parent.append(element("small", text));
  }
  function progressNode(progress) {
    const box = element("div", null, "admin-progress");
    const percent = (progress.exercises / (progress.total || 1)).toLocaleString(
      locale,
      {
        style: "percent",
        maximumFractionDigits: 1,
      },
    );
    box.append(element("strong", percent));
    const meter = element("progress");
    meter.max = progress.total || 1;
    meter.value = progress.exercises;
    meter.setAttribute(
      "aria-label",
      t("Activities completed", "Actividades completadas"),
    );
    box.append(meter);
    line(
      box,
      progress.exercises +
        " / " +
        progress.total +
        " " +
        t("activities", "actividades"),
    );
    return box;
  }
  const panel = element("section", null, "course-admin");
  root.replaceChildren(panel);
  const heading = element("h1", t("Administration", "Administración"));
  heading.tabIndex = -1;
  const nav = element("div", null, "admin-sections");
  nav.setAttribute("role", "group");
  nav.setAttribute(
    "aria-label",
    t("Admin sections", "Secciones de administración"),
  );
  const students = button(t("Learners", "Alumnos"), () => select(false));
  const invites = button(t("Tutor invitations", "Invitaciones del tutor"), () =>
    select(true),
  );
  nav.append(students);
  if (canSponsor) nav.append(invites);
  const section = element("div");
  panel.append(heading, nav, section);

  function select(invitations) {
    requestId++;
    students.setAttribute("aria-pressed", String(!invitations));
    invites.setAttribute("aria-pressed", String(invitations));
    section.replaceChildren();
    if (invitations) {
      section.className = "admin-invitations";
      showInvitations(section);
    } else {
      section.className = "";
      roster();
    }
  }

  function loading(box) {
    const status = element("p", t("Loading…", "Cargando…"));
    status.setAttribute("role", "status");
    box.replaceChildren(status);
    return status;
  }
  function failed(box, error, retry) {
    box.replaceChildren(
      element("p", error.message),
      button(t("Try again", "Volver a intentar"), retry, "admin-link"),
    );
  }

  function roster() {
    section.replaceChildren();
    const bar = element("form", null, "admin-search");
    const input = element("input");
    input.type = "search";
    input.value = search;
    input.maxLength = 254;
    input.placeholder = t(
      "Search by email or account",
      "Buscar por correo o cuenta",
    );
    input.setAttribute("aria-label", input.placeholder);
    const submit = element("button", t("Search", "Buscar"));
    submit.type = "submit";
    const refresh = button(t("Refresh", "Actualizar"), () => load());
    bar.append(input, submit, refresh);
    const context = element(
      "p",
      t(
        "Active time measures practice in the current tab and pauses after one minute without interaction. The latest visit supplies the approximate country and referring site when available.",
        "El tiempo de práctica se mide en la pestaña activa y se pausa tras un minuto sin interacción. La última visita indica el país aproximado y el sitio de procedencia cuando están disponibles.",
      ),
      "admin-caption",
    );
    const body = element("div");
    section.append(bar, context, body);
    bar.onsubmit = (e) => {
      e.preventDefault();
      search = input.value.trim();
      offset = 0;
      void load();
    };
    input.addEventListener("search", () => {
      if (!input.value && search) {
        search = "";
        offset = 0;
        void load();
      }
    });
    async function load() {
      const seq = ++requestId;
      loading(body);
      try {
        const page = await request("/admin/learners", { offset, search });
        if (seq !== requestId || !body.isConnected) return;
        body.replaceChildren(
          element(
            "h2",
            page.count +
              " " +
              (page.count === 1
                ? t("learner", "alumno")
                : t("learners", "alumnos")),
          ),
        );
        if (!page.count) {
          body.append(
            element(
              "p",
              search
                ? t(
                    "No matching accounts.",
                    "Ninguna cuenta coincide con la búsqueda.",
                  )
                : t(
                    "Learners appear when they open the course with their account.",
                    "Los alumnos aparecen al abrir el curso con su cuenta.",
                  ),
            ),
          );
          return;
        }
        const wrap = element("div", null, "admin-table-wrap");
        const table = element("table", null, "admin-table");
        const headers = [
          t("Learner", "Alumno"),
          t("Progress", "Avance"),
          t("Active practice", "Práctica activa"),
          t("Last activity", "Última actividad"),
          t("Entry", "Procedencia"),
        ];
        const tr = table.createTHead().insertRow();
        for (const name of headers) {
          const th = element("th", name);
          th.scope = "col";
          tr.append(th);
        }
        const tbody = table.createTBody();
        for (const row of page.rows) {
          const tr = tbody.insertRow();
          const cells = headers.map((h) => {
            const cell = tr.insertCell();
            cell.dataset.label = h;
            return cell;
          });
          cells[0].append(
            button(row.email || row.id, () => detail(row), "admin-link"),
          );
          if (row.stalledCount)
            cells[0].append(
              element(
                "small",
                t("Needs review", "Para revisar") + " · " + row.stalledCount,
                "admin-warn",
              ),
            );
          cells[1].append(progressNode(row.progress));
          cells[2].textContent = duration(row.active_ms);
          if (row.seen) {
            cells[3].append(
              element(
                "strong",
                t(...(actionLabels[row.last_action] || actionLabels.visit)),
              ),
            );
            line(cells[3], title(row.last_lesson));
            line(cells[3], date.format(row.seen));
          } else {
            cells[3].textContent = t(
              "Previous sign-in",
              "Inicio de sesión anterior",
            );
            line(cells[3], row.prior_signin);
          }
          cells[4].append(
            element(
              "strong",
              row.country
                ? regions.of(row.country)
                : t("Country unavailable", "País sin registrar"),
            ),
          );
          line(
            cells[4],
            row.seen
              ? row.source || t("Direct or unknown", "Directo o desconocido")
              : "",
          );
        }
        wrap.append(table);
        body.append(wrap);
        if (offset || page.hasMore) {
          const pager = element("div", null, "admin-pages");
          const prev = button(t("Previous", "Anterior"), () => {
            offset = Math.max(0, offset - pageSize);
            void load();
          });
          const next = button(t("Next", "Siguiente"), () => {
            offset += pageSize;
            void load();
          });
          prev.disabled = !offset;
          next.disabled = !page.hasMore;
          pager.append(
            prev,
            element(
              "span",
              offset +
                1 +
                "–" +
                (offset + page.rows.length) +
                " / " +
                page.count,
            ),
            next,
          );
          body.append(pager);
        }
      } catch (error) {
        if (seq === requestId) failed(body, error, load);
      }
    }
    void load();
  }
  async function detail(row) {
    const seq = ++requestId;
    section.replaceChildren(
      button(t("← All learners", "← Todos los alumnos"), roster, "admin-link"),
    );
    section.append(element("h2", row.email || row.id));
    const box = element("div");
    section.append(box);
    loading(box);
    try {
      const data = await request("/admin/learner", { id: row.id });
      if (seq !== requestId || !box.isConnected) return;
      const stats = element("div", null, "admin-stats");
      for (const [name, value] of [
        [
          t("Activities completed", "Actividades completadas"),
          data.progress.exercises + " / " + data.progress.total,
        ],
        [
          t("Lessons completed", "Lecciones completadas"),
          data.progress.lessons + " / " + data.progress.lessonTotal,
        ],
        [t("Active practice", "Práctica activa"), duration(row.active_ms)],
      ]) {
        const item = element("div");
        item.append(element("small", name), element("strong", value));
        stats.append(item);
      }
      box.replaceChildren(
        stats,
        element("h3", t("Exercises to review", "Ejercicios para revisar")),
      );
      box.append(
        element(
          "p",
          t(
            "Three or more incorrect checks on an unfinished exercise.",
            "Tres o más intentos incorrectos en un ejercicio pendiente.",
          ),
        ),
      );
      if (!data.stalled.length)
        box.append(
          element(
            "p",
            t(
              "No exercises meet this condition.",
              "Ningún ejercicio cumple esta condición.",
            ),
          ),
        );
      for (const item of data.stalled)
        box.append(
          element(
            "p",
            title(item.lesson) +
              " · " +
              item.misses +
              " " +
              t("incorrect checks", "intentos incorrectos"),
            "admin-warn",
          ),
        );
      box.append(
        element("h3", t("Practice by exercise", "Práctica por ejercicio")),
      );
      if (!data.practice.length)
        box.append(
          element(
            "p",
            t(
              "Activity will appear after the next practice session.",
              "La actividad aparecerá después de la próxima práctica.",
            ),
          ),
        );
      const list = element("ul", null, "admin-exercises");
      for (const item of data.practice) {
        const li = element("li");
        li.append(element("strong", title(item.lesson)));
        const parts = [
          [item.views, t("visits", "visitas")],
          [item.runs, t("runs", "ejecuciones")],
          [item.misses, t("incorrect", "incorrectas")],
          [item.passes, t("correct", "correctas")],
          [item.hints, t("hints", "pistas")],
          [item.tutor, t("tutor questions", "consultas al tutor")],
          [item.notes, t("note views", "consultas de apuntes")],
          [item.videos, t("video opens", "aperturas del video")],
        ]
          .filter(([n]) => n)
          .map(([n, name]) => n + " " + name);
        if (item.active_ms) parts.push(duration(item.active_ms));
        line(li, parts.join(" · "));
        list.append(li);
      }
      box.append(list);
    } catch (error) {
      if (seq === requestId) failed(box, error, () => detail(row));
    }
  }
  select(false);
}
