import { exerciseId, projectLesson, projectProgress, projectGuideDays, trialNames, trialKey, trialKeys, validPrediction, weekNumber } from "./learning-path.js";
import { mountProject } from "./project-ui.js";

(async function () {
  const lessons = JSON.parse(document.getElementById("course").textContent);
  const $ = (id) => document.getElementById(id);
  const newIssueURL = $("feedbackGitHub").href;
  // Reports use public catalog titles even when an account loads its own lessons.
  const publicLessonTitles = new Map(
    lessons.map((lesson) => [lesson.url, [lesson.title, lesson.es.title]]),
  );
  const escapeHTML = (value) =>
    String(value).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  // Clerk owns authentication. Each signed-in learner has an independent local cache.
  function loadClerkScript(src, attributes = {}) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      Object.assign(script, {
        src,
        crossOrigin: "anonymous",
        async: true,
        onload: resolve,
        onerror: reject,
      });
      Object.assign(script.dataset, attributes);
      document.head.append(script);
    });
  }
  async function startClerk() {
    const response = await fetch("/api/config");
    if (!response.ok) return null;
    const { clerkHost, publishableKey } = await response.json();
    if (!clerkHost || !publishableKey) return null;
    await Promise.all([
      loadClerkScript(clerkHost + "/npm/@clerk/ui@1/dist/ui.browser.js"),
      loadClerkScript(
        clerkHost + "/npm/@clerk/clerk-js@6/dist/clerk.browser.js",
        { clerkPublishableKey: publishableKey },
      ),
    ]);
    await window.Clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } });
    return window.Clerk;
  }
  const clerkReady = startClerk();
  let restoring = false;
  try {
    restoring = sessionStorage.getItem("virbloc.learn.restore") === "1";
    sessionStorage.removeItem("virbloc.learn.restore");
  } catch {}
  const clerk = await (
    restoring
      ? clerkReady
      : Promise.race([
          clerkReady,
          new Promise((resolve) => setTimeout(() => resolve(null), 2200)),
        ])
  ).catch(() => null);
  const learner = clerk?.user?.id || "";
  let accountChanging = false;
  clerkReady
    .then((client) =>
      client?.addListener(({ user }) => {
        if ((user?.id || "") !== learner && !accountChanging) {
          accountChanging = true;
          try {
            if (user) sessionStorage.setItem("virbloc.learn.restore", "1");
          } catch {}
          location.reload();
        }
      }),
    )
    .catch(() => {});
  const guestKey = "virbloc.learn.python.v1";
  const storageKey = learner ? guestKey + "." + learner : guestKey;
  function progressCredential() {
    return learner && !accountChanging && window.Clerk?.user?.id === learner
      ? learner
      : "";
  }
  function claimGuestPractice() {
    if (!learner) return;
    try {
      const raw = localStorage.getItem(guestKey);
      if (!raw || localStorage.getItem(storageKey)) return;
      const guest = JSON.parse(raw);
      const hasWork = ["done", "drafts", "inputs", "checks", "answers", "predictions", "trials"].some((field) =>
        Object.keys(guest[field] || {}).length > 0);
      if (!hasWork || sessionStorage.getItem(storageKey + ".guest-choice")) return;
      const consent = window.confirm(guest.language === "en"
        ? "Add the guest exercises and code saved in this browser to your signed-in account?"
        : "¿Quieres añadir a tu cuenta los ejercicios y el código que se guardaron como visitante en este navegador?");
      sessionStorage.setItem(storageKey + ".guest-choice", "1");
      if (!consent) return;
      delete guest._progressV1;
      localStorage.setItem(storageKey, JSON.stringify(guest));
      localStorage.removeItem(guestKey);
    } catch {}
  }
  claimGuestPractice();
  let workspaceCatalog = null;
  let canSponsor = false;
  let canReviewReports = false;
  let tracker;
  let savedProvider = null,
    hasInvitation = false;
  if (learner) {
    try {
      const workspace = await cloudRequest("/workspace", {}, learner, 18000);
      workspaceCatalog = workspace.catalog;
      canSponsor = workspace.canSponsor ?? Boolean(workspaceCatalog);
      canReviewReports = workspace.canReviewReports === true;
      savedProvider = workspace.provider || null;
      hasInvitation = workspace.sponsored === true;
      if (workspaceCatalog) {
        lessons.splice(0, lessons.length, ...workspaceCatalog.lessons);
        document.getElementById("dictionary").textContent = JSON.stringify(
          workspaceCatalog.dictionary,
        );
      }
    } catch {
      const message = document.createElement("p");
      message.textContent = "No se pudo cargar tu cuenta. ";
      const retry = document.createElement("button");
      retry.textContent = "Volver a intentar";
      retry.onclick = () => location.reload();
      message.append(retry);
      document.body.replaceChildren(message);
      return;
    }
  }
  let tutorKey = "",
    connected = Boolean(canSponsor || savedProvider || hasInvitation);
  let lastIssuedCode = "";
  async function cloudRequest(path, body, identity, timeout) {
    const headers = { "Content-Type": "application/json" };
    const usesTutor = path === "/ask" || path === "/project/plan";
    if (usesTutor && !learner) headers["X-OpenAI-Key"] = tutorKey;
    else {
      if (usesTutor) identity = learner;
      if (!identity || identity !== progressCredential())
        throw Error("Inicia sesión.");
      const token = await clerk.session.getToken();
      if (!token || identity !== progressCredential())
        throw Error("La sesión cambió.");
      headers.Authorization = "Bearer " + token;
    }
    const response = await fetch("/api" + path, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      credentials: "omit",
      keepalive: path === "/activity",
      signal: AbortSignal.timeout(timeout),
    });
    const data = await response.json();
    if (!response.ok) {
      if (
        usesTutor &&
        response.status === 403 &&
        !savedProvider &&
        !canSponsor
      ) {
        hasInvitation = false;
        connected = false;
      }
      throw Error(data.error || "Error de conexión.");
    }
    return data;
  }
  const providerNames = {
    openai: "OpenAI",
    anthropic: "Anthropic (Claude)",
    gemini: "Google Gemini",
  };
  function tutorElement(tag, text) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function tutorField(form, caption, field) {
    const label = tutorElement("label", caption);
    label.append(field);
    form.append(label);
  }
  function tutorForm(parent, title, handler) {
    const form = tutorElement("form"),
      submit = tutorElement("button", title),
      message = tutorElement("small");
    message.setAttribute("role", "status");
    form.append(submit, message);
    parent.append(form);
    form.onsubmit = async (e) => {
      e.preventDefault();
      submit.disabled = true;
      message.textContent = "";
      try {
        await handler();
      } catch (err) {
        message.textContent = err.message;
      } finally {
        submit.disabled = false;
      }
    };
    return form;
  }
  function tutorGroup(box, title) {
    const section = tutorElement("details");
    section.append(tutorElement("summary", title));
    box.append(section);
    return section;
  }
  function applyTutorSetting(state) {
    savedProvider = state.provider;
    hasInvitation = state.sponsored === true;
    connected = Boolean(canSponsor || savedProvider || hasInvitation);
    configureTutor();
  }
  function configureTutor() {
    const box = $("pairBody"),
      t = chatText;
    box.replaceChildren();
    const status = savedProvider
      ? t("Connected with ", "Conectado con ") + providerNames[savedProvider]
      : canSponsor
        ? t(
            "Your OpenAI tutor is connected.",
            "Tu tutor de OpenAI está conectado.",
          )
        : hasInvitation
          ? t("Your course tutor is sponsored.", "Tienes acceso al tutor del curso por invitación.")
          : "";
    if (status) box.append(tutorElement("p", status));
    box.append(tutorElement("p", t(
      "When you ask, the tutor uses this exercise and recent messages. In a decision exercise it can use your choices and reasoning. In Python it can use your code and output. Cloudflare checks sponsored questions and OpenAI answers them. Use fictional practice data.",
      "Al preguntar, el tutor usa el ejercicio y los últimos mensajes. En las prácticas de decisión puede usar tus elecciones y tu razonamiento. En Python puede usar tu código y su salida. Cloudflare revisa las consultas patrocinadas y OpenAI responde. Practica con datos ficticios.",
    )));
    if (!learner) {
      const login = tutorElement(
        "button",
        t(
          "Sign in to save a key or use an invitation",
          "Inicia sesión para guardar una clave o usar una invitación",
        ),
      );
      login.type = "button";
      login.onclick = openProgressAccount;
      box.append(login);
    }
    const settings = tutorGroup(
      box,
      learner
        ? t("My API key", "Mi clave API")
        : t("Use OpenAI in this tab", "Usar OpenAI en esta pestaña"),
    );
    if (!status && learner) settings.open = true;
    settings.append(
      tutorElement(
        "p",
        learner
          ? t(
              "Your provider receives your questions and lesson context and bills your account. Your key is stored encrypted.",
              "Tu proveedor recibe tus preguntas y el contexto de la lección y cobra el consumo a tu cuenta. Tu clave se guarda cifrada.",
            )
          : t(
              "The key lasts until you close or reload this tab.",
              "La clave dura hasta que cierres o recargues esta pestaña.",
            ),
      ),
    );
    const provider = tutorElement("select"),
      input = tutorElement("input");
    input.type = "password";
    input.autocomplete = "off";
    input.required = true;
    input.maxLength = 512;
    for (const [value, name] of Object.entries(providerNames)) {
      const option = tutorElement("option", name);
      option.value = value;
      provider.append(option);
    }
    provider.value = savedProvider || "openai";
    const save = tutorForm(
      settings,
      learner
        ? t("Save to my account", "Guardar en mi cuenta")
        : t("Use key", "Usar clave"),
      async () => {
        const key = input.value.trim();
        if (learner) {
          const state = await cloudRequest(
            "/tutor/key",
            { provider: provider.value, key },
            learner,
            15000,
          );
          input.value = "";
          applyTutorSetting(state);
        } else {
          tutorKey = key;
          connected = true;
          input.value = "";
          renderGuide();
          $("pairBox").open = false;
        }
      },
    );
    const fields = tutorElement("div");
    save.prepend(fields);
    if (learner) tutorField(fields, t("Provider", "Proveedor"), provider);
    tutorField(fields, t("API key", "Clave API"), input);
    if (savedProvider || tutorKey) {
      tutorForm(
        settings,
        t("Remove saved key", "Quitar la clave"),
        async () => {
          if (learner)
            applyTutorSetting(
              await cloudRequest("/tutor/remove", {}, learner, 15000),
            );
          else {
            tutorKey = "";
            connected = false;
            configureTutor();
          }
        },
      );
    }
    if (!learner) return;
    if (canSponsor) {
      ownerInvitations(box);
      return;
    }
    const group = tutorGroup(box, t("Use an invitation", "Usar invitación")),
      code = tutorElement("input");
    code.placeholder = "VL-…";
    code.autocomplete = "off";
    code.required = true;
    code.maxLength = 40;
    if (savedProvider)
      group.append(
        tutorElement(
          "p",
          t(
            "Your saved key takes priority. Remove it to use sponsored questions.",
            "Tu clave guardada tiene prioridad. Quítala para usar las preguntas patrocinadas.",
          ),
        ),
      );
    const form = tutorForm(
      group,
      t("Redeem code", "Canjear código"),
      async () => {
        applyTutorSetting(
          await cloudRequest(
            "/tutor/redeem",
            { code: code.value.trim() },
            learner,
            15000,
          ),
        );
      },
    );
    const entry = tutorElement("div");
    form.prepend(entry);
    tutorField(entry, t("Invitation code", "Código de invitación"), code);
  }
  function ownerInvitations(box, expanded = false) {
    const t = chatText,
      group = tutorGroup(box, t("Invite people", "Invitar personas"));
    group.append(
      tutorElement(
        "p",
        t(
          "Each code can sponsor one account. You can support five people at a time. Codes have no expiry or lifetime question limit. Share them privately.",
          "Cada código activa el tutor del curso para una cuenta. Puedes patrocinar a cinco personas a la vez. Los códigos no caducan y las consultas del curso son ilimitadas. Compártelos en privado.",
        ),
      ),
    );
    const label = tutorElement("input"),
      receipt = tutorElement("div"),
      list = tutorElement("div");
    label.required = true;
    label.maxLength = 64;
    function showCode() {
      receipt.replaceChildren();
      if (!lastIssuedCode) return;
      const code = tutorElement("input");
      code.readOnly = true;
      code.value = lastIssuedCode;
      code.onclick = () => code.select();
      tutorField(
        receipt,
        t("New invitation code", "Nuevo código de invitación"),
        code,
      );
    }
    async function refresh() {
      const { invitations } = await cloudRequest(
        "/invites/list",
        {},
        learner,
        15000,
      );
      list.replaceChildren();
      const seats = invitations.filter((item) => item.claimed).length;
      list.append(tutorElement("p", t("Sponsored accounts", "Cuentas patrocinadas") + " · " + seats + " / 5"));
      for (const item of invitations) {
        const row = tutorElement("div"),
          state = item.claimed
            ? t("Redeemed", "Canjeada")
            : t("Available", "Disponible");
        row.className = "invitation-row";
        row.append(
          tutorElement(
            "p",
            item.label +
              " · " +
              state +
              " · " +
              item.used +
              t(" course answers", " respuestas del tutor"),
          ),
        );
        const actions = tutorElement("div");
        actions.className = "invite-actions";
        row.append(actions);
        if (!item.claimed && item.recoverable) {
          const button = tutorElement(
            "button",
            t("Copy code", "Copiar código"),
          );
          button.type = "button";
          const result = tutorElement("small");
          result.setAttribute("role", "status");
          button.onclick = async () => {
            button.disabled = true;
            result.replaceChildren();
            try {
              const { code } = await cloudRequest(
                "/invites/reveal",
                { id: item.id },
                learner,
                15000,
              );
              try {
                await navigator.clipboard.writeText(code);
                result.textContent = t("Copied", "Copiado");
              } catch {
                const field = tutorElement("input");
                field.readOnly = true;
                field.value = code;
                tutorField(
                  result,
                  t("Select and copy", "Selecciona y copia"),
                  field,
                );
                field.select();
              }
            } catch (error) {
              result.textContent = error.message;
            } finally {
              button.disabled = false;
            }
          };
          actions.append(button, result);
        } else if (!item.claimed) {
          actions.append(
            tutorElement(
              "small",
              t(
                "Use the original copy of this code.",
                "Usa la copia original de este código.",
              ),
            ),
          );
        }
        tutorForm(actions, t("Revoke", "Revocar"), async () => {
          await cloudRequest(
            "/invites/revoke",
            { id: item.id },
            learner,
            15000,
          );
          lastIssuedCode = "";
          showCode();
          await refresh();
        });
        list.append(row);
      }
    }
    const create = tutorForm(
      group,
      t("Create invitation", "Crear invitación"),
      async () => {
        const result = await cloudRequest(
          "/invites/create",
          { label: label.value.trim() },
          learner,
          15000,
        );
        lastIssuedCode = result.code;
        label.value = "";
        showCode();
        await refresh();
      },
    );
    const fields = tutorElement("div");
    create.prepend(fields);
    tutorField(
      fields,
      t("Name for this invitation", "Nombre de la invitación"),
      label,
    );
    group.append(receipt, list);
    showCode();
    group.ontoggle = () => {
      if (group.open)
        refresh().catch((err) => {
          list.textContent = err.message;
        });
    };
    group.open = expanded;
  }

  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey)) || {};
  } catch {
    saved = {};
  }
  saved.done ||= {};
  saved.drafts ||= {};
  saved.steps ||= {};
  saved.inputs ||= {};
  saved.predictions ||= {};
  saved.trials ||= {};
  saved.answers ||= {};
  saved.checks ||= {};
  let storageFailed = false;
  function save() {
    saveProgressLocally();
  }
  function saveExercise() {
    saved.lesson = current.url;
    saved.steps[practiceId(current)] = step;
    save();
  }
  const activities = (l) => l.tasks || [l.quiz, l.extraQuiz];
  const total = lessons.reduce((n, l) => n + activities(l).length, 0);
  const guideDays = workspaceCatalog?.guideDays || JSON.parse(document.getElementById("guide-days").textContent);
  function lessonFromURL(url) {
    const params = new URL(url, location.href).searchParams,
      id = params.get("case") || guideDays[params.get("guideDay")]?.[0],
      slug = params.get("lesson");
    if (typeof id === "string" && id) return lessons.find((l) => l.url === "case:" + id);
    if (slug)
      return lessons.find(
        (l) =>
          !l.url.startsWith("case:") &&
          new URL(l.url).pathname.replace(/^\/+/, "") ===
            slug.replace(/^\/+/, ""),
      );
  }
  const requestedLesson = lessonFromURL(location.href);
  let requestedProjectWeek = requestedLesson?.mode === "project" ? weekNumber(new URL(location.href).searchParams.get("week")) : undefined;
  const studyDay = new URL(location.href).searchParams.get("guideDay");
  const dayPractice = guideDays[studyDay];
  let current =
    requestedLesson ||
    lessons.find((l) => l.url === saved.lesson) ||
    lessons.find(
      (l) => l.url === (workspaceCatalog?.first || lessons[0].url),
    ) ||
    lessons[0];
  let step = 0,
    tab = "practice",
    choice = null,
    worker = null,
    timer;
  const practiceId = exerciseId;
  const key = (l = current, i = step) => practiceId(l) + "#" + i;
  const lastRuns = new Map(),
    conversations = new Map(),
    pendingQuestions = new Map();
  const groupES = {
    "Business automation": "Automatización de negocios",
    "Agent projects": "Proyectos de agentes",
    "Final challenges": "Retos finales",
    [workspaceCatalog?.workshop || "Agent design lab"]:
      workspaceCatalog?.workshopEs || "Laboratorio de agentes",
    "Applied AI cases": "Casos prácticos de IA",
    Introduction: "Introducción",
    "Getting started": "Primeros pasos",
    "Python basics": "Fundamentos de Python",
    "Working with data": "Trabajar con datos",
    "Control flow": "Control de flujo",
    "Data structures": "Estructuras de datos",
    Functions: "Funciones",
    "Libraries and APIs": "Bibliotecas y API",
    "Practical Python": "Python práctico",
    "Error handling": "Manejo de errores",
    Classes: "Clases",
    "Developer tools": "Herramientas de desarrollo",
    "Next steps": "Próximos pasos",
  };
  const lang = () => saved.language || "both";
  function tx(en, es) {
    return lang() === "en" || !es
      ? en
      : lang() === "es" || en === es
        ? es
        : en + " / " + es;
  }
  function pair(en, es) {
    if (lang() === "en" || !es)
      return (
        '<span lang="en" data-es="' +
        escapeHTML(es || "") +
        '">' +
        escapeHTML(en) +
        "</span>"
      );
    if (lang() === "es" || en === es)
      return '<span lang="es">' + escapeHTML(es) + "</span>";
    return (
      '<span lang="en" data-es="' +
      escapeHTML(es || "") +
      '">' +
      escapeHTML(en) +
      '</span><span class="translated" lang="es">' +
      escapeHTML(es) +
      "</span>"
    );
  }
  const wordsES = {
    batch: [
      "lote",
      "Un grupo de elementos que procesas juntos. Por ejemplo, batch_a = 12 indica que el lote A contiene 12 muestras.",
    ],
    remainder: [
      "residuo",
      "La cantidad que sobra al formar todos los grupos completos.",
    ],
    boundary: [
      "límite",
      "El punto en el que una regla empieza o deja de cumplirse.",
    ],
    override: [
      "anular una regla",
      "Elegir otro resultado aunque la regla habitual dé uno distinto.",
    ],
    variable: ["variable", "Un nombre que hace referencia a un valor."],
    assign: ["asignar", "Hacer que un nombre se refiera a un valor."],
    string: ["cadena", "Una secuencia de caracteres de texto."],
    integer: ["entero", "Un número sin parte decimal, por ejemplo 7, 0 o -3."],
    float: [
      "número de punto flotante",
      "Un número almacenado en punto flotante, por ejemplo 2.5.",
    ],
    whitespace: [
      "espacio en blanco",
      "Espacios, tabulaciones y saltos de línea.",
    ],
    indent: ["sangrar", "Añadir espacios al comienzo de una línea."],
    loop: ["bucle", "Un conjunto de instrucciones que se repiten."],
    condition: ["condición", "Una prueba que decide qué código se ejecuta."],
    index: [
      "índice",
      "La posición de un elemento de una secuencia. En Python comienza en cero.",
    ],
    key: [
      "clave",
      "Un valor que permite buscar una entrada en un diccionario.",
    ],
    argument: [
      "argumento",
      "Un valor que le pasas a una función cuando la llamas.",
    ],
    return: [
      "devolver",
      "Entregar un resultado al código que hizo la llamada.",
    ],
    instance: [
      "instancia",
      "Un objeto particular creado a partir de una clase.",
    ],
    inherit: ["heredar", "Recibir comportamiento de una clase base."],
    exception: ["excepción", "Una señal que interrumpe la ejecución normal."],
    path: ["ruta", "La ubicación de un archivo o carpeta."],
    directory: [
      "directorio",
      "Una carpeta que puede contener archivos y otras carpetas.",
    ],
    commit: ["commit", "Una instantánea del proyecto guardada en Git."],
    repository: ["repositorio", "Un proyecto y el historial de sus cambios."],
    stage: ["preparar", "Seleccionar un cambio para el siguiente commit."],
    dependency: ["dependencia", "Un paquete que necesita un proyecto."],
    interpreter: [
      "intérprete",
      "El programa que ejecuta las instrucciones de Python.",
    ],
    environment: [
      "entorno",
      "Las herramientas y la configuración disponibles para un programa.",
    ],
    request: [
      "solicitud",
      "Un mensaje que pide datos o una acción a un servicio.",
    ],
    response: ["respuesta", "El mensaje que devuelve un servicio."],
    output: ["salida", "El resultado que produce un programa."],
    input: ["entrada", "Los datos que recibe un programa."],
  };
  const label = (id, en, es) => {
    if ($(id)) $(id).textContent = shellText(en, es);
  };
  function renderLessonPager() {
    const position = courseOrder.indexOf(current);
    const previous = courseOrder[position - 1],
      next = courseOrder[position + 1];
    const pager = $("lessonPager");
    pager.setAttribute(
      "aria-label",
      tx("Lesson navigation", "Navegación entre lecciones"),
    );
    $("lessonView").dataset.layout =
      tab === "reference" || !current.tasks || ["decisions", "project"].includes(current.mode) ? "reading" : "editor";
    $("prevlesson").hidden = !previous;
    function link(id, destination, label, title, arrow) {
      const a = $(id);
      a.href = destination
        ? shellAddress("lesson", destination)
        : shellAddress("progress");
      a.innerHTML =
        '<span class="pager-label"><span aria-hidden="true">' +
        arrow +
        "</span>" +
        escapeHTML(label) +
        '</span><span class="pager-title">' +
        title +
        "</span>";
      a.onclick = (event) => {
        if (
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        if (destination) {
          selectLesson(destination);
          $("title").focus({ preventScroll: true });
        } else setShellPage("progress", true);
      };
    }
    if (previous)
      link(
        "prevlesson",
        previous,
        shellText("Previous", "Anterior"),
        pair(previous.title, previous.es.title),
        "←",
      );
    link(
      "nextlesson",
      next,
      next
        ? shellText("Next lesson", "Siguiente lección")
        : shellText("End of course", "Fin del curso"),
      next
        ? pair(next.title, next.es.title)
        : pair("View my progress", "Ver mi progreso"),
      "→",
    );
  }

  function applyLanguage() {
    const l = current,
      e = l.es,
      t = activities(l)[step],
      u = activities(e)[step];
    document.documentElement.lang = lang() === "es" ? "es" : "en";
    $("lang").value = lang();
    $("title").innerHTML = pair(l.title, e.title);
    $("intro").innerHTML = pair(l.intro, e.intro);
    $("intro").hidden = l.mode === "decisions" && tab === "practice";
    $("reading").innerHTML =
      "<summary>" +
      shellText("Before you practice", "Antes de practicar") +
      "</summary><p>" +
      pair(e.readingEn, e.readingEs) +
      "</p>";
    $("crumb").textContent = tx(l.group, groupES[l.group]);
    label("practice", "Practice", "Práctica");
    label("reference", "Field notes", "Apuntes");
    $("search").placeholder = shellText("Search lessons…", "Buscar lecciones…");
    $("section").textContent =
      tx("Python for AI", "Python para IA") +
      " · " +
      tx("Lesson", "Lección") +
      " " +
      (lessons.indexOf(l) + 1);
    $("vbCredits").textContent = shellText("Credits", "Créditos");
    $("sideTitle").textContent = shellText(...routeOf(current).title);
    document.querySelector(".brand small").textContent = shellText(
      "Python & AI agents",
      "Python y agentes de IA",
    );
    label("source", "Read the handbook lesson ↗", "Leer la lección original ↗");
    renderLessonPager();
    document.querySelector(".lessonhead .study-guide")?.remove();
    document
      .querySelector(".lessonhead")
      .insertAdjacentHTML("beforeend", readingGuide(current));
    refreshCase();
    if (tab === "reference") {
      const notes = $("workspace").querySelector(".notes");
      notes.querySelector(".micro").textContent = tx(
        "Concept reference",
        "Conceptos",
      );
      notes.querySelector("h2").textContent = tx(
        "What to remember",
        "Qué recordar",
      );
      [...notes.querySelectorAll("article")].forEach(
        (a, i) => (a.innerHTML = pair(l.notes[i], e.notes[i])),
      );
      const box = $("workspace").querySelector(".vocab");
      if (box) {
        box.querySelector("summary").textContent = tx(
          "Word bank",
          "Vocabulario",
        );
        for (const dt of box.querySelectorAll("dt")) {
          const w = dt.dataset.word || dt.textContent;
          dt.dataset.word = w;
          const v = vocabulary.find(([term]) => term === w);
          dt.textContent = tx(w, wordsES[w][0]);
          dt.nextElementSibling.innerHTML = pair(v[1], wordsES[w][1]);
        }
      }
      if ($("batchDrawing")) {
        const panel = $("batchDrawing").parentElement;
        panel.querySelector(".micro").textContent = tx(
          "Interactive example",
          "Ejemplo interactivo",
        );
        panel.querySelector("h2").textContent = tx(
          "Build a batch",
          "Forma un lote",
        );
        panel.querySelectorAll("label")[0].firstChild.nodeValue =
          tx("Training images", "Imágenes") + " ";
        panel.querySelectorAll("label")[1].firstChild.nodeValue =
          tx("Batch size", "Tamaño del lote") + " ";
        $("sampleCount").oninput();
      }
      return;
    }
    const card = $("workspace").querySelector(".card");
    if (l.mode === "project") {
      const id = key();
      card.querySelector("h2").innerHTML = pair(t.name, u.name);
      if (waitingForProjectPull) {
        const status = $("projectLab");
        status.setAttribute("role", "status");
        status.textContent = shellText("Opening your saved project…", "Abriendo tu proyecto guardado…");
        return;
      }
      mountProject($("projectLab"), {
        t: shellText, raw: saved.inputs[id], legacy: saved.inputs[l.url + "#0"],
        rawTrials: Object.fromEntries(trialNames.map(name => [name, saved.trials[trialKey(name)]])),
        initialWeek: requestedProjectWeek, connected: () => connected,
        changeWeek: week => {
          requestedProjectWeek = week; recordShellPage("lesson", true);
          const study = document.querySelector(".lessonhead .lesson-study");
          if (study) study.outerHTML = readingGuide(l);
        },
        connect: () => { toggleGuide(true); $("pairBox").open = true; $("pairBox").querySelector("summary").focus(); },
        save: (design, trials, finished) => {
          saved.inputs[id] = design;
          for (const name of trialNames) saved.trials[trialKey(name)] = trials[name];
          const changed = typeof finished === "boolean" && Boolean(saved.done[id]) !== finished;
          if (changed) saved.done[id] = finished;
          save();
          if (changed) { updateProgress(); showNav(); }
        },
        compile: body => cloudRequest("/project/plan", body, null, 95000),
        activity: action => tracker?.action(action),
      });
      return;
    }
    document.querySelector(".taskselect .micro").textContent =
      (isCase(current)
        ? shellText("Challenge", "Reto")
        : shellText("Exercise", "Ejercicio")) +
      " " +
      (step + 1) +
      " / " +
      activities(l).length;
    if (l.mode === "decisions") {
      renderDecision(t, u);
      return;
    }
    if (!l.tasks) {
      card.querySelector("h2").innerHTML = pair(t.question, u.question);
      if (!predictionGate(t)) return;
      [...$("options").children].forEach(
        (b, i) => (b.innerHTML = pair(t.options[i], u.options[i])),
      );
      renderQuizState();
      return;
    }
    card.querySelector("h2").innerHTML = pair(t.name, u.name);
    card.querySelector(".prompt").innerHTML = pair(t.prompt, u.prompt);
    card.querySelector(".prompt + .micro").textContent = tx(
      "Expected output",
      "Salida esperada",
    );
    const helps = card.querySelectorAll(".help:not(.walkthrough)");
    helps[0].querySelector("summary").textContent = shellText("Hint", "Pista");
    helps[0].querySelector("p").innerHTML = pair(t.hint, u.hint);
    helps[1].querySelector("summary").textContent = shellText(
      "See solution",
      "Ver solución",
    );
    helps[1].querySelector("p").innerHTML = pair(t.why, u.why);
    renderWalkthrough(card, t, u);
    label("run", "▷ Run", "▷ Ejecutar");
    label("check", "Check output", "Comprobar salida");
    label("stop", "Stop", "Detener");
    label("reset", "Reset", "Restablecer");
    $("programInput").querySelector("label").textContent = shellText(
      "What will you enter when Python asks?",
      "¿Qué responderás cuando Python pregunte?",
    );
    $("inputHelp").textContent = shellText(
      "Each input() reads one response. Separate multiple responses with |.",
      "Cada input() lee una respuesta. Si te pide varias, sepáralas con |.",
    );
    $("editorKeys").textContent = shellText(
      "Tab indents. Press Escape to move to Run.",
      "Tab añade sangría. Pulsa Esc para pasar a Ejecutar.",
    );
    $("code").title = $("editorKeys").textContent;
    updateProgramInput($("code"));
    let el = $("indentLevel");
    if (!el) {
      el = document.createElement("div");
      el.id = "indentLevel";
      el.className = "indentlevel";
      document.querySelector(".codebox").after(el);
      const code = $("code");
      code.addEventListener("click", () => indentInfo(code));
      code.addEventListener("keyup", () => indentInfo(code));
    }
    let buttons = $("touchIndent");
    if (!buttons) {
      buttons = document.createElement("div");
      buttons.id = "touchIndent";
      buttons.className = "touch-indent";
      buttons.innerHTML =
        '<span></span><button id="lessIndent" type="button">−4</button><button id="moreIndent" type="button">+4</button>';
      el.before(buttons);
      for (const button of buttons.querySelectorAll("button")) {
        button.onpointerdown = (event) => event.preventDefault();
        button.onclick = () => {
          const code = $("code");
          editIndent(code, button.id === "lessIndent", true);
          code.oninput();
          code.focus({ preventScroll: true });
        };
      }
    }
    buttons.querySelector("span").textContent = shellText("Indent", "Sangría");
    $("lessIndent").setAttribute(
      "aria-label",
      tx("Decrease indentation", "Reducir sangría"),
    );
    $("moreIndent").setAttribute(
      "aria-label",
      tx("Increase indentation", "Aumentar sangría"),
    );
    if (
      $("output").textContent === "Ready to run." ||
      $("output").dataset.ready === "yes"
    ) {
      if (!lastRuns.has(key())) {
        $("output").textContent = tx("Ready to run.", "Listo para ejecutar.");
        $("output").dataset.ready = "yes";
      }
    }
    indentInfo($("code"));
  }
  function renderWalkthrough(card, task, translated) {
    if (!Array.isArray(task.steps) || !task.steps.length) return;
    let box = card.querySelector(".walkthrough");
    if (!box) {
      box = document.createElement("details");
      box.className = "help walkthrough";
      box.dataset.visible = "1";
      box.innerHTML =
        '<summary></summary><ol></ol><button class="reveal-step" type="button"></button><div class="reason" hidden></div>';
      card.querySelector(".help:last-child").before(box);
    }
    const shown = Math.min(Number(box.dataset.visible), task.steps.length);
    box.querySelector("summary").textContent = tx(
      "Step-by-step guide",
      "Guía paso a paso",
    );
    const items = box.querySelector("ol");
    items.replaceChildren();
    for (let i = 0; i < shown; i++) {
      const li = document.createElement("li");
      li.innerHTML = pair(task.steps[i], translated.steps?.[i]);
      items.append(li);
    }
    const next = box.querySelector("button");
    next.hidden = shown >= task.steps.length;
    next.textContent =
      tx("Reveal next step", "Ver el siguiente paso") +
      " (" +
      (shown + 1) +
      " / " +
      task.steps.length +
      ")";
    next.onclick = () => {
      box.dataset.visible = String(shown + 1);
      renderWalkthrough(card, task, translated);
    };
    const why = box.querySelector(".reason");
    why.hidden = shown < task.steps.length;
    if (!why.hidden)
      why.innerHTML =
        "<strong>" +
        tx("Why this approach?", "¿Por qué este enfoque?") +
        "</strong><p>" +
        pair(task.why, translated.why) +
        "</p>";
  }
  function updateProgramInput(code) {
    const task = activities(current)[step];
    const usesInput = /\binput\s*\(/;
    $("programInput").hidden = !(
      usesInput.test(code.value) ||
      usesInput.test(task.starter) ||
      usesInput.test(task.prompt)
    );
  }
  function indentInfo(code) {
    const before = code.value.slice(0, code.selectionStart);
    const row = before.split("\n").length;
    const spaces = code.value
      .split("\n")
      [row - 1].match(/^[ \t]*/)[0]
      .replace(/\t/g, "    ").length;
    $("indentLevel").textContent =
      shellText("Line " + row, "Línea " + row) +
      (spaces || current.url.endsWith("/python-syntax")
        ? " · " +
          shellText(
            spaces + " leading spaces",
            spaces + " espacios antes del código",
          )
        : "");
  }
  function editIndent(code, outdent, wholeLine = false) {
    const { selectionStart: start, selectionEnd: end, value } = code;
    const lineStart = start === 0 ? 0 : value.lastIndexOf("\n", start - 1) + 1;
    if (!outdent && !wholeLine && start === end) {
      code.setRangeText(
        " ".repeat(4 - ((start - lineStart) % 4)),
        start,
        end,
        "end",
      );
      return;
    }
    const last = end > start && value[end - 1] === "\n" ? end - 1 : end;
    let lineEnd = value.indexOf("\n", last);
    if (lineEnd === -1) lineEnd = value.length;
    const raw = value.slice(lineStart, lineEnd);
    const edited = raw
      .split("\n")
      .map((line) =>
        outdent ? line.replace(/^( {1,4}|\t)/, "") : "    " + line,
      )
      .join("\n");
    code.setRangeText(edited, lineStart, lineEnd, "select");
    if (start === end)
      code.setSelectionRange(
        Math.max(lineStart, start + edited.length - raw.length),
        Math.max(lineStart, start + edited.length - raw.length),
      );
  }
  function context() {
    const a = activities(current)[step],
      translated = activities(current.es)[step];
    if (current.mode === "project") return {language: lang(), lessonId: current.url, stepIndex: step, project_week: currentProjectWeek(current)};
    const prediction = Array.isArray(a.options) ? {response_pending: !predictionReleased(a)} : {};
    if (current.mode === "decisions") {
      const selected = a.kind === "sequence" ? workflowState(a).order : [saved.answers[key()]?.choice];
      return { ...prediction, language: lang(), lessonId: current.url, stepIndex: step, lesson: current.title,
        selectedSteps: selected.filter(Number.isInteger), reasoning: saved.drafts[key()] || "" };
    }
    const run = lastRuns.get(key());
    return {
      ...prediction, language: lang(),
      lessonId: current.url,
      stepIndex: step,
      lesson: current.title,
      lesson_es: current.es.title,
      view: tab,
      workplace_scenario: a.story,
      reading: current.es.readingEn,
      notes: current.notes,
      exercise: a.prompt || a.question,
      exercise_es: translated.prompt || translated.question,
      exercise_number: step + 1,
      name: a.name,
      expected: a.expected,
      hint: a.hint,
      options: a.options,
      selected: choice == null ? undefined : a.options?.[choice],
      code: ($("code")?.value ?? saved.drafts[key()] ?? a.starter ?? "").slice(
        0,
        10000,
      ),
      last_run: run
        ? { code: run.code.slice(0, 5000), output: run.output.slice(-4000) }
        : null,
      feedback: $("message")?.textContent || "",
      visible_output: $("output")?.textContent.slice(-3000),
    };
  }
  const norm = (s) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  function offlineAnswer(question) {
    const q = norm(question),
      l = current,
      e = l.es,
      t = activities(l)[step],
      u = activities(e)[step],
      c = context();
    const english =
      lang() === "en" ||
      (lang() === "both" &&
        /\b(what|why|how|give|explain|please|which|does|is the|help me)\b/.test(
          q,
        ));
    const localAnswer = (en, es) => (english ? en : es);
    if (l.mode === "project") return localAnswer(t.prep, u.prep) + "\n\n" + localAnswer(t.why, u.why);
    if (c.response_pending) {
      const reading = l.mode === "decisions" ? l.study.sources[t.source] : null;
      return (reading ? localAnswer(reading.focusEn, reading.focusEs) + "\n\n" : "") + localAnswer(
        "What do you think will happen? Write a first response and name one detail in the reading or example that supports it.",
        "¿Qué crees que pasará? Escribe tu primera respuesta y señala un detalle de la lectura o del ejemplo que la apoye."
      );
    }
    if (l.mode === "decisions") {
      const source = l.study.sources[t.source], item = english ? t : u;
      if (saved.done[key()] || /por qu[eé]|why|criterio|feedback/.test(q)) return item.why;
      return localAnswer(source.focusEn, source.focusEs) + "\n\n" +
        item.story + "\n\n" + (item.kind === "sequence"
          ? localAnswer("Which step supplies the information the next one needs?", "¿Qué paso aporta la información que necesita el siguiente?")
          : item.prompt);
    }
    const asksWhy = /por que|why|asi como|asi esta|like this|no entiendo/.test(
      q,
    );
    if (
      /indent|sangr|espacios|spaces/.test(q) ||
      (asksWhy && l.url.endsWith("/python-syntax"))
    ) {
      return localAnswer(
        "Python uses the spaces at the start of a line to tell which instructions belong together. After an if, the indented lines run only when its condition is true. Moving a line back to the same margin as the if puts it outside that decision. If that leaves the block empty, Python reports an indentation error.",
        "Python mira los espacios al principio de la línea para saber qué instrucciones van juntas. Después de un if, las líneas con sangría se ejecutan solo si la condición es verdadera. Si vuelves al margen del if, esa línea queda fuera de la decisión. Si el bloque queda vacío, Python avisa que falta una línea con sangría.",
      );
    }
    if (isCase(l) && /\bbatch(es)?\b|\blotes?\b/.test(q))
      return localAnswer(
        "A batch is a group of items processed together. Here is the current situation: " +
          t.story,
        "Un lote es un grupo de elementos que se procesan juntos. En este ejercicio: " +
          u.story,
      );
    if (
      /\bbatch(es)?\b|\blotes?\b/.test(q) &&
      l.title === "Operators" &&
      step === 0
    )
      return localAnswer(
        "A batch is a group of images. Here, images = 29 is the total and batch_size = 6 is the number per group. How many groups of 6 can you fill before you run out?",
        "Un batch es un lote de imágenes. Aquí images = 29 es el total y batch_size = 6 es la cantidad por lote. ¿Cuántos grupos de 6 puedes llenar antes de que te falten imágenes?",
      );
    if (/\bbatch(es)?\b|\blotes?\b/.test(q))
      return localAnswer(
        "A batch is a group. In Python basics, if batch_a = 12 and batch_b = 7, the names refer to counts of items. The + operator adds the counts, so print(batch_a + batch_b) displays 19. What would it print if batch_b changed to 1?",
        "Batch significa «lote». En Fundamentos, si batch_a = 12 y batch_b = 7, los nombres representan cantidades de elementos. El operador + suma esas cantidades, así que print(batch_a + batch_b) muestra 19. ¿Qué mostraría si cambiaras batch_b a 1?",
      );
    if (/error|traceback|failed|fall[oó]/.test(q) && c.last_run?.output) {
      const line = c.last_run.output.trim().split("\n").pop();
      const diagnostics = {
        IndentationError: [
          "Check the spaces before the first instruction of the block.",
          "Revisa los espacios antes de la primera instrucción del bloque.",
        ],
        NameError: [
          "Check where you assigned this name and whether its spelling matches.",
          "Comprueba dónde asignaste ese nombre y si se escribe igual.",
        ],
        TypeError: [
          "Inspect the types of the two values with type().",
          "Inspecciona los tipos de los valores con type().",
        ],
        SyntaxError: [
          "Check the punctuation, quotes and colon near the indicated line.",
          "Revisa los signos, comillas y dos puntos cerca de la línea indicada.",
        ],
        ZeroDivisionError: [
          "Print the divisor before the division. What value did it receive?",
          "Imprime el divisor antes de la división. ¿Qué valor recibió?",
        ],
      };
      for (const [name, answer] of Object.entries(diagnostics)) {
        if (line.includes(name)) return line + "\n\n" + localAnswer(...answer);
      }
    }
    if (/pista|hint|primer paso|first step|start|empezar/.test(q) && t.hint)
      return localAnswer(t.hint, u.hint);
    const ignore = new Set(
      "que como por para una los las con cual esta este what why the this how does and can you python explicame explain".split(
        " ",
      ),
    );
    const tokens = [...new Set(q.match(/[a-z0-9_]+/g) || [])].filter(
      (w) => w.length > 2 && !ignore.has(w),
    );
    const candidates = l.notes
      .map((n, i) => [n, e.notes[i]])
      .concat([[e.readingEn, e.readingEs]]);
    const ranked = candidates
      .map((pair) => ({
        pair,
        score: tokens.reduce(
          (sum, w) => sum + (norm(pair.join(" ")).includes(w) ? 1 : 0),
          0,
        ),
      }))
      .sort((a, b) => b.score - a.score);
    if (ranked[0].score) return localAnswer(...ranked[0].pair);
    if (/por que|why|funciona|work|explica|explain/.test(q) && t.why && l.tasks)
      return localAnswer(t.why, u.why);
    if (/significa|means?|meaning|traduc|word|palabra/.test(q)) {
      const found = vocabulary.find(
        ([w]) => q.includes(w) || q.includes(norm(wordsES[w][0])),
      );
      if (found)
        return localAnswer(
          found[0] + " — " + found[1],
          wordsES[found[0]][0] + " — " + wordsES[found[0]][1],
        );
    }
    return localAnswer(
      "The built-in guide can explain this lesson, give a hint, or discuss indentation. For a detailed answer about your own code, open Tutor settings to connect a provider or use an invitation. A starting point for this exercise: " +
        (t.hint || e.readingEn),
      "La guía incluida puede explicar esta lección, dar pistas o explicar la sangría. Para una respuesta libre acerca de tu código, abre Ajustes del tutor para conectar un proveedor o usar una invitación. Puedes empezar por aquí: " +
        (u.hint || e.readingEs),
    );
  }
  const threadKey = () => "tutor";
  const chatText = (english, spanish) => (lang() === "en" ? english : spanish);
  function appendChatLine(parent, text) {
    const line = document.createElement("p");
    for (const part of text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g)) {
      if (
        (part.startsWith("**") && part.endsWith("**")) ||
        (part.startsWith("`") && part.endsWith("`"))
      ) {
        const bold = part.startsWith("**"),
          el = document.createElement(bold ? "b" : "code");
        el.textContent = part.slice(bold ? 2 : 1, bold ? -2 : -1);
        line.append(el);
      } else line.append(part);
    }
    parent.append(line);
  }
  function redrawChat() {
    const log = $("chatLog");
    if (!log) return;
    log.replaceChildren();
    const messages = conversations.get(threadKey()) || [];
    if (!messages.length) {
      const p = document.createElement("p");
      p.className = "chat-welcome";
      p.textContent = chatText(
        "What would you like to understand?",
        "¿Qué te gustaría entender?",
      );
      log.append(p);
    }
    for (const msg of messages) {
      const b = document.createElement("div");
      b.className = "bubble " + msg.role;
      b.setAttribute(
        "aria-label",
        msg.role === "user" ? chatText("You", "Tú") : "Tutor",
      );
      for (const [i, part] of msg.text.split(/```(?:[\w+-]*\n)?/).entries()) {
        if (i % 2) {
          const pre = document.createElement("pre");
          pre.textContent = part.trimEnd();
          b.append(pre);
          continue;
        }
        for (const paragraph of part.trim().split(/\n\s*\n/)) {
          if (paragraph && !/^---+$/.test(paragraph))
            appendChatLine(b, paragraph.replace(/^#{1,6} /gm, ""));
        }
      }
      log.append(b);
    }
    if (pendingQuestions.has(threadKey())) {
      const status = document.createElement("p");
      status.textContent = chatText("Thinking…", "Pensando…");
      log.append(status);
    }
    log.scrollTop = log.scrollHeight;
  }
  async function askTutor(question) {
    question = question.trim().slice(0, 1600);
    const id = threadKey();
    if (!question || pendingQuestions.has(id)) return;
    tracker?.action("tutor");
    const chat = conversations.get(id) || [];
    conversations.set(id, chat);
    const history = chat
      .slice(-6)
      .map((m) => ({
        role: m.role,
        text: m.text.slice(0, 1600),
        lesson: m.lesson,
      }));
    const inLesson = document.body.dataset.screen === "lesson";
    const body = {
      ...(inLesson
        ? context()
        : { language: lang(), view: document.body.dataset.screen }),
      question,
      history,
    };
    if (!connected && !inLesson) {
      $("pairBox").open = true;
      return;
    }
    chat.push({ role: "user", text: question, lesson: body.lesson });
    const model = connected;
    let answer;
    pendingQuestions.set(id, true);
    if ($("question")) $("question").value = "";
    renderGuide();
    try {
      answer = model
        ? (await cloudRequest("/ask", body, null, 95000)).answer
        : offlineAnswer(question);
    } catch (err) {
      answer =
        tx("The tutor could not reply.", "El tutor no pudo responder.") +
        " " +
        err.message;
    } finally {
      pendingQuestions.delete(id);
    }
    chat.push({ role: "assistant", model, text: answer });
    if (threadKey() === id) renderGuide();
  }
  let displayedGuideKey = null;
  function renderGuide() {
    const box = $("guide");
    if (box.hidden) return;
    const same = displayedGuideKey === threadKey(),
      draft = same ? $("question")?.value || "" : "",
      configOpen = same && $("pairBox")?.open;
    displayedGuideKey = threadKey();
    const lesson =
      document.body.dataset.screen === "lesson"
        ? chatText(current.title, current.es.title)
        : "";
    const account = chatText("Tutor settings", "Ajustes del tutor");
    box.innerHTML =
      '<header class="chat-head"><span class="chat-emblem" aria-hidden="true">' +
      shellIcon("tutor") +
      '</span><div><h2>Tutor</h2><small></small></div><button type="button" id="closeGuide" aria-label="' +
      chatText("Close chat", "Cerrar chat") +
      '">×</button></header><details id="pairBox"><summary>' +
      account +
      '</summary><div id="pairBody"></div></details><div id="chatLog" role="log" aria-live="polite"></div><form id="askForm"><textarea id="question" rows="2" maxlength="1600"></textarea><button type="submit" id="sendQ"><span aria-hidden="true">↑</span></button></form>';
    box.querySelector(".chat-head small").textContent = connected
      ? lesson || chatText("Python & AI", "Python e IA")
      : chatText("Local guide", "Guía local");
    const placeholder = lesson && current.mode === "decisions"
      ? chatText("What evidence supports my choice?", "¿Qué dato respalda mi decisión?")
      : chatText("Ask a question…", "Escribe tu pregunta…");
    $("question").placeholder = placeholder;
    $("question").setAttribute("aria-label", placeholder);
    $("sendQ").setAttribute("aria-label", chatText("Send", "Enviar"));
    configureTutor();
    $("pairBox").open = configOpen;
    $("askForm").onsubmit = (event) => {
      event.preventDefault();
      askTutor($("question").value);
    };
    $("sendQ").disabled = pendingQuestions.has(threadKey());
    $("question").value = draft;
    $("question").onkeydown = (e) => {
      if (
        e.key === "Enter" &&
        !e.shiftKey &&
        !e.isComposing &&
        matchMedia("(pointer:fine)").matches
      ) {
        e.preventDefault();
        $("askForm").requestSubmit();
      }
    };
    $("closeGuide").onclick = () => toggleGuide(false);
    redrawChat();
  }
  function toggleGuide(open) {
    $("guide").hidden = !open;
    $("guideToggle").setAttribute("aria-expanded", open);
    if (open) {
      renderGuide();
      (matchMedia("(pointer:fine)").matches
        ? $("question")
        : $("closeGuide")
      ).focus({ preventScroll: true });
    } else $("guideToggle").focus();
  }
  $("guideToggle").onclick = () => toggleGuide($("guide").hidden);
  $("guide").addEventListener("keydown", (evt) => {
    if (evt.key === "Escape") toggleGuide(false);
  });
  $("lang").onchange = () => {
    saved.language = $("lang").value;
    save();
    applyLanguage();
    showNav();
    updateProgress();
    renderGuide();
  };

  const isCase = (lesson) => lesson.url.startsWith("case:");
  const workshop = workspaceCatalog?.workshop || "Agent design lab";
  const isAgentLab = (l) => l.group === workshop;
  const routes = [
    {
      id: "python",
      title: ["Python foundations", "Bases de Python"],
      description: [
        "Install your tools, then learn Python with short questions and code practice.",
        "Instala tus herramientas y aprende Python con preguntas y práctica de código.",
      ],
    },
    {
      id: "applied",
      title: ["Applied AI", "IA aplicada"],
      description: [
        "Use data to check predictions, measure error and decide when a person should review.",
        "Usa datos para comprobar predicciones, medir errores y decidir cuándo pedir revisión.",
      ],
    },
    {
      id: "business",
      title: ["Business operations", "Operaciones de negocio"],
      description: [
        "Choose what starts an automation, which records it needs and when to call in a person.",
        "Elige qué inicia una automatización, qué datos necesita y cuándo debe intervenir una persona.",
      ],
    },
    {
      id: "agents",
      title: ["Build agents", "Crear agentes"],
      description: [
        "Give an agent tools, route requests and decide when a person should review the result.",
        "Dale herramientas a un agente, dirige solicitudes y decide cuándo una persona debe revisar el resultado.",
      ],
    },
    {
      id: "final",
      title: ["Final challenges", "Retos finales"],
      description: [
        "Build an automation in your own words and test it with different inputs.",
        "Construye una automatización con tus palabras y pruébala con distintos datos.",
      ],
    },
  ];
  const routeGroups = {
    "Applied AI cases": "applied",
    "Business automation": "business",
    [workshop]: "agents",
    "Agent projects": "agents",
    "Final challenges": "final",
  };
  function routeOf(lesson) {
    return routes.find((r) => r.id === (routeGroups[lesson.group] || "python"));
  }
  for (const route of routes)
    route.lessons = lessons.filter((l) => routeOf(l) === route);
  const courseOrder = routes.flatMap((route) => route.lessons);
  const countActivities = (list) =>
    list.reduce((count, l) => count + activities(l).length, 0);
  function lessonLink(l) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "route-lesson";
    const completed = activities(l).filter(
      (_, i) => saved.done[key(l, i)],
    ).length;
    button.innerHTML =
      "<span>" +
      pair(l.title, l.es.title) +
      "</span><small>" +
      completed +
      " / " +
      activities(l).length +
      "</small>";
    if (l === current) button.setAttribute("aria-current", "page");
    button.onclick = () => {
      $("caseList").close();
      $("side").classList.remove("show");
      $("search").value = "";
      selectLesson(l);
      $("title").focus({ preventScroll: true });
    };
    return button;
  }
  function chooseRoute(route) {
    const dialog = $("caseList"),
      list = $("caseLinks"),
      info = $("caseMenuInfo");
    list.replaceChildren();
    info.replaceChildren();
    list.className = route ? "route-topics" : "route-catalog";
    $("routeBack").hidden = !route;
    $("caseTitle").textContent = route
      ? tx(...route.title)
      : tx("Learning paths", "Rutas de aprendizaje");
    if (!route) {
      const count = document.createElement("p");
      count.className = "course-total";
      count.textContent = tx(
        total + " activities in the course",
        total + " actividades en el curso",
      );
      info.append(count);
      for (const item of routes.filter((r) => r.lessons.length)) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "route-card";
        button.dataset.route = item.id;
        button.innerHTML =
          '<span class="route-card-main"><strong>' +
          pair(...item.title) +
          "</strong><span>" +
          pair(...item.description) +
          '</span></span><b class="route-n">' +
          countActivities(item.lessons) +
          "</b>";
        if (item.id === "agents") {
          const labCount = countActivities(item.lessons.filter(isAgentLab));
          const projectsCount = countActivities(
            item.lessons.filter((l) => l.group === "Agent projects"),
          );
          const counts = document.createElement("small");
          counts.className = "route-breakdown";
          counts.textContent =
            shellText("Agent lab", "Laboratorio") +
            " · " +
            labCount +
            (projectsCount
              ? "  /  " + tx("Projects", "Proyectos") + " · " + projectsCount
              : "");
          button.querySelector(".route-card-main").append(counts);
        }
        button.setAttribute(
          "aria-label",
          tx(...item.title) +
            " · " +
            countActivities(item.lessons) +
            " " +
            tx("activities", "actividades"),
        );
        button.onclick = () => {
          chooseRoute(item);
          $("caseTitle").focus();
        };
        list.append(button);
      }
    } else {
      const summary = document.createElement("p");
      summary.className = "course-total";
      summary.textContent = tx(
        countActivities(route.lessons) + " activities in this path",
        countActivities(route.lessons) + " actividades en esta ruta",
      );
      info.append(summary);
      for (const group of new Set(route.lessons.map((l) => l.group))) {
        const members = route.lessons.filter((l) => l.group === group);
        const topic = document.createElement("details");
        topic.name = "catalog-topic";
        topic.dataset.topic = group;
        topic.open =
          route.lessons.every((l) => l.group === group) ||
          (routeOf(current) === route
            ? group === current.group
            : group === route.lessons[0].group);
        const heading = document.createElement("summary");
        heading.textContent =
          tx(group, groupES[group]) + " · " + countActivities(members);
        topic.append(heading);
        for (const l of members) topic.append(lessonLink(l));
        list.append(topic);
      }
    }
    if (!dialog.open) dialog.showModal();
  }
  $("caseButton").onclick = () => chooseRoute();
  $("closeCases").onclick = () => $("caseList").close();
  $("routeBack").onclick = () => {
    chooseRoute();
    $("caseTitle").focus();
  };
  function refreshCase() {
    const isApplied = isCase(current),
      route = routeOf(current);
    $("caseButton").textContent = tx("Paths", "Rutas");
    $("routeBack").textContent = tx("All paths", "Todas las rutas");
    $("source").hidden = isApplied;
    const within = route.lessons.indexOf(current) + 1;
    $("section").textContent =
      shellText(...route.title) + " · " + within + " / " + route.lessons.length;
    if (isApplied && tab === "practice") {
      const task = current.tasks[step],
        es = current.es.tasks[step];
      $("reading").innerHTML =
        "<summary>" +
        shellText("Workplace scenario", "Escenario de trabajo") +
        "</summary><p>" +
        pair(task.story, es.story) +
        "</p>";
    }
    if (isAgentLab(current) && tab === "reference") {
      let refs = $("agentRefs");
      if (!refs) {
        refs = document.createElement("details");
        refs.id = "agentRefs";
        refs.className = "agentSources";
        $("workspace").append(refs);
      }
      refs.innerHTML =
        "<summary>" +
        tx("Agent references", "Referencias sobre agentes") +
        "</summary>";
      for (const [name, url] of [
        [
          tx("Workflow patterns · Anthropic", "Patrones de flujos · Anthropic"),
          "https://www.anthropic.com/research/building-effective-agents",
        ],
        [
          tx(
            "Agent orchestration · OpenAI",
            "Orquestación de agentes · OpenAI",
          ),
          "https://openai.github.io/openai-agents-python/multi_agent/",
        ],
        [
          "Model Context Protocol",
          "https://modelcontextprotocol.io/docs/learn/architecture",
        ],
        ...(workspaceCatalog
          ? [
              [
                tx("Optional implementation", "Implementación opcional"),
                workspaceCatalog.example,
              ],
            ]
          : []),
      ]) {
        const a = document.createElement("a");
        a.href = url;
        a.target = "_blank";
        a.rel = "noreferrer";
        a.textContent = name;
        refs.append(a);
      }
    }
    $("wordTip").textContent = shellText(
      "Select an English word for its meaning.",
      "Selecciona una palabra en inglés para ver su significado.",
    );
  }
  const lexicon = JSON.parse($("dictionary").textContent);
  const glossary = {
    shift: [
      "turno; cambio",
      "sustantivo o verbo",
      "En a new shift o the morning shift, shift significa «turno de trabajo». En a shift in demand es «un cambio en la demanda».",
    ],
    task: [
      "tarea",
      "sustantivo",
      "En an open task, open describe el estado de la tarea.",
    ],
    enough: [
      "suficiente",
      "determinante o adverbio",
      "En enough time, enough va antes del sustantivo incontable. Después de un adjetivo, se dice full enough.",
    ],
    has: [
      "ha; tiene",
      "verbo",
      "En has arrived, has forma el presente perfecto junto al participio arrived. Con un objeto directo, has puede expresar posesión.",
    ],
    arrived: [
      "llegó; llegado",
      "verbo en pasado o participio",
      "En has arrived expresa que algo ya ha llegado y el resultado importa ahora.",
    ],
    reaches: [
      "alcanza",
      "verbo en presente",
      "La terminación -es concuerda con un sujeto singular: the total reaches 30.",
    ],
    minute: [
      "minuto",
      "sustantivo",
      "One minute expresa una unidad de tiempo.",
    ],
    minutes: [
      "minutos",
      "sustantivo plural",
      "En ten minutes, el número modifica al sustantivo en plural.",
    ],
    timer: [
      "temporizador",
      "sustantivo",
      "En start a timer, timer es el objeto del verbo start.",
    ],
    crossing: [
      "cruce; cruzando",
      "sustantivo o forma en -ing",
      "En a threshold crossing, crossing nombra un evento: el cruce del umbral.",
    ],
    entry: [
      "entrada",
      "sustantivo",
      "En a journal entry, journal indica de qué tipo de entrada se trata.",
    ],
    cutoff: [
      "punto de corte o umbral",
      "sustantivo",
      "En above the cutoff se compara una puntuación con el límite elegido.",
    ],
    tasks: [
      "tareas",
      "sustantivo plural",
      "En pending tasks, pending describe el estado de las tareas.",
    ],
    note: [
      "nota",
      "sustantivo",
      "En a short note, short describe la extensión de la nota.",
    ],
    notes: [
      "notas",
      "sustantivo plural",
      "Notes es el plural de note.",
    ],
    mean: [
      "media; significar",
      "sustantivo o verbo",
      "En the mean of the values es la media aritmética. En what does it mean? equivale a «significar».",
    ],
    labelled: [
      "etiquetado; etiquetó",
      "participio o pasado",
      "En labelled notes actúa como adjetivo. En has labelled forma parte del presente perfecto.",
    ],
    estimate: [
      "estimación; estimar",
      "sustantivo o verbo",
      "An estimate es una estimación. To estimate a wait es estimar una espera.",
    ],
    training_data: [
      "datos de entrenamiento",
      "grupo nominal",
      "Training modifica a data.",
    ],

    batch: [
      "lote",
      "sustantivo",
      "Un lote contiene varios elementos. El plural es batches, con -es después de -ch.",
    ],
    batches: [
      "lotes",
      "sustantivo plural",
      "Batch termina en -ch. Para formar el plural añadimos -es: one batch, two batches.",
    ],
    threshold: [
      "umbral",
      "sustantivo",
      "A threshold es un límite. Above the threshold significa «por encima del umbral».",
    ],
    confidence: [
      "confianza",
      "sustantivo",
      "En confidence score, confidence modifica a score: «puntuación de confianza».",
    ],
    reading: [
      "lectura",
      "sustantivo o forma en -ing",
      "A sensor reading es una medición. En is reading, reading forma un verbo en presente continuo.",
    ],
    readings: [
      "lecturas o mediciones",
      "sustantivo plural",
      "La -s indica varias mediciones: one reading, two readings.",
    ],
    label: [
      "etiqueta; etiquetar",
      "sustantivo o verbo",
      "A label es una etiqueta. To label a sample expresa la acción de etiquetar una muestra.",
    ],
    queue: [
      "cola; poner en cola",
      "sustantivo o verbo",
      "A review queue es una cola de revisión. To queue an image es poner una imagen en espera.",
    ],
    true: [
      "verdadero",
      "adjetivo",
      "En inglés se escribe true. En código Python, True empieza por mayúscula.",
    ],
    false: [
      "falso",
      "adjetivo",
      "En Python el valor booleano se escribe False. En prosa inglesa se usa false.",
    ],
    train: [
      "entrenar; tren",
      "verbo o sustantivo",
      "En train a model, train es un verbo y a model es su complemento directo.",
    ],
    training: [
      "entrenamiento",
      "forma en -ing",
      "En training data, training describe para qué sirven los datos: son datos de entrenamiento.",
    ],
    prompt: [
      "instrucción; consigna",
      "sustantivo o verbo",
      "Como sustantivo, a prompt puede ser una instrucción para un modelo. To prompt someone es pedirle a alguien que responda.",
    ],
    model: [
      "modelo; modelar",
      "sustantivo o verbo",
      "En the model predicts, model es el sujeto. En to model demand funciona como verbo.",
    ],
    output: [
      "salida; resultado",
      "sustantivo o verbo",
      "The expected output significa «la salida esperada». El adjetivo expected precede al sustantivo.",
    ],
    if: [
      "si",
      "conjunción",
      "If introduce una condición. En “if the list is empty”, la acción depende de que la lista esté vacía.",
    ],
    each: [
      "cada",
      "determinante",
      "Each va seguido de un sustantivo singular: each batch, «cada lote».",
    ],
    every: [
      "cada; todos los",
      "determinante",
      "Every 10 minutes expresa un intervalo. Every batch lleva un sustantivo singular.",
    ],
    when: [
      "cuando; cuándo",
      "conjunción o adverbio",
      "When the timer starts introduce el momento de una acción. When does it start? pregunta cuándo ocurre.",
    ],
    whether: [
      "si",
      "conjunción",
      "Check whether introduce dos posibilidades: comprueba si algo ocurre o no.",
    ],
    should: [
      "debería",
      "verbo modal",
      "Después de should se usa la forma base: should run, «debería ejecutarse».",
    ],
    must: [
      "debe",
      "verbo modal",
      "Must expresa una obligación y lleva un verbo en forma base: must check.",
    ],
    can: [
      "puede; poder",
      "verbo modal",
      "Can va seguido de un verbo sin to: can detect significa «puede detectar».",
    ],
    does: [
      "hace; auxiliar de pregunta",
      "verbo auxiliar o principal",
      "En Why does it work?, does marca presente y tercera persona. Work queda en forma base.",
    ],
    the: [
      "el, la, los, las",
      "artículo definido",
      "The señala algo identificable en el contexto. Su forma no cambia en plural.",
    ],
    a: [
      "un, una",
      "artículo indefinido",
      "A precede a un sustantivo contable singular que comienza con sonido consonántico.",
    ],
    an: [
      "un, una",
      "artículo indefinido",
      "An precede a un sustantivo singular que comienza con sonido vocálico: an image.",
    ],
    to: [
      "a; para; marca de infinitivo",
      "preposición o partícula",
      "En to check, to introduce el infinitivo. En send to the queue introduce el destino.",
    ],
    are: [
      "son; están",
      "verbo",
      "Are es una forma de be para you, we o they y para sujetos en plural.",
    ],
    is: [
      "es; está",
      "verbo",
      "Is es la forma de be que acompaña a he, she, it o a un sujeto singular.",
    ],
    pending: [
      "pendiente",
      "adjetivo",
      "En pending work, pending indica que aún queda trabajo por hacer.",
    ],
    time: [
      "tiempo",
      "sustantivo",
      "En enough time, time se refiere a una cantidad de tiempo.",
    ],
  };
  const gram = {
    n: [
      "sustantivo",
      "Puede nombrar una cosa, idea o cantidad. Busca el artículo o el adjetivo que lo acompaña.",
    ],
    v: [
      "verbo",
      "Fíjate en el sujeto, el tiempo y el complemento para interpretar la acción.",
    ],
    adj: [
      "adjetivo",
      "En inglés suele ir delante del sustantivo o después de be.",
    ],
    adv: [
      "adverbio",
      "Puede indicar cómo, cuándo o con qué frecuencia ocurre la acción.",
    ],
    prep: ["preposición", "Relaciona su complemento con el resto de la frase."],
    pron: [
      "pronombre",
      "Su referencia depende de quién o qué se menciona en el texto.",
    ],
    conj: ["conjunción", "Une palabras u oraciones."],
    pn: ["nombre propio", "Nombra una entidad concreta."],
  };
  function lookupWord(raw) {
    const w = raw.toLowerCase();
    if (Object.hasOwn(glossary, w.replace(/ /g, "_")))
      return glossary[w.replace(/ /g, "_")];
    const stems = [];
    if (w.endsWith("ies")) stems.push(w.slice(0, -3) + "y");
    if (w.endsWith("ing"))
      stems.push(w.slice(0, -3), w.slice(0, -3) + "e", w.slice(0, -4));
    if (w.endsWith("ed"))
      stems.push(w.slice(0, -1), w.slice(0, -2), w.slice(0, -3));
    if (w.endsWith("es")) stems.push(w.slice(0, -2));
    if (w.endsWith("s")) stems.push(w.slice(0, -1));
    const base = [w, ...stems].find(
      (k) => Object.hasOwn(lexicon, k) || Object.hasOwn(glossary, k),
    );
    if (!base) return null;
    if (Object.hasOwn(glossary, base))
      return [
        glossary[base][0],
        glossary[base][1],
        "Forma de " + base + ". " + glossary[base][2],
      ];
    const entries = Object.entries(lexicon[base]);
    const types = entries.map(([p]) => gram[p]?.[0] || p).filter(Boolean);
    const note =
      entries.length === 1
        ? gram[entries[0][0]]?.[1] ||
          "Observa cómo se relaciona con las palabras vecinas."
        : "Puede desempeñar distintas funciones. Usa la frase y su traducción para elegir el sentido.";
    return [
      entries
        .flatMap(([, v]) => v.slice(0, 3))
        .slice(0, 7)
        .join(" · "),
      types.join(" / "),
      (base === w ? "" : "Forma de " + base + ". ") + note,
    ];
  }
  let activeWord = null,
    selectionTimer;
  const closeWord = () => {
    $("wordPanel").hidden = true;
    activeWord = null;
  };
  function showWord() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return;
    const range = sel.getRangeAt(0),
      parent = sel.anchorNode?.parentElement;
    const en = parent?.closest('[lang="en"]');
    if (
      !en ||
      en === document.documentElement ||
      !en.closest("main") ||
      !en.contains(range.endContainer) ||
      !en.contains(range.startContainer)
    )
      return;
    const word = sel
      .toString()
      .trim()
      .replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g, "");
    if (!/^[a-zA-Z][a-zA-Z’-]*(?: [a-zA-Z’-]+){0,5}$/.test(word)) return;
    const prefix = document.createRange();
    prefix.selectNodeContents(en);
    prefix.setEnd(range.startContainer, range.startOffset);
    const content = en.textContent,
      offset = prefix.toString().length;
    const before = content.slice(0, offset);
    const left = before.search(/[^.!?\n]*$/);
    const after = content.slice(offset);
    const end = after.search(/[.!?](?:\s|$)|\n/);
    const sentence = content
      .slice(Math.max(0, left), end < 0 ? content.length : offset + end + 1)
      .trim()
      .slice(0, 850);
    activeWord = {
      word,
      sentence,
      translation: en.dataset.es || en.nextElementSibling?.textContent || "",
    };
    const entry = lookupWord(word),
      panel = $("wordPanel"),
      rect = range.getBoundingClientRect();
    $("chosenWord").textContent = word;
    $("wordMeaning").textContent = entry
      ? entry[0]
      : "Consulta la traducción del pasaje o pide al tutor el sentido de esta expresión.";
    $("wordGram").textContent = entry
      ? [entry[1], entry[2]].filter(Boolean).join(" · ")
      : "";
    $("wordExample").textContent = sentence;
    $("wordTranslation").textContent = activeWord.translation;
    panel.hidden = false;
    panel.style.left =
      Math.max(8, Math.min(rect.left, innerWidth - panel.offsetWidth - 8)) +
      "px";
    panel.style.top =
      Math.max(
        8,
        Math.min(rect.bottom + 8, innerHeight - panel.offsetHeight - 8),
      ) + "px";
  }
  document.addEventListener("selectionchange", () => {
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(showWord, 220);
  });
  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest("#wordPanel")) closeWord();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeWord();
  });
  $("closeWord").onclick = closeWord;
  $("askWord").onclick = () => {
    if (!activeWord) return;
    const { word, sentence } = activeWord;
    const question =
      "En la frase «" +
      sentence +
      "», ¿qué significa «" +
      word +
      "» en español? Explica su función gramatical en esta frase y dame otro ejemplo en inglés con traducción.";
    closeWord();
    window.getSelection()?.removeAllRanges();
    toggleGuide(true);
    if (connected) {
      askTutor(question);
    } else {
      $("question").value = question;
      $("pairBox").open = true;
    }
  };

  const initialShellParams = new URLSearchParams(location.search);
  const initialShellPage = requestedLesson
    ? "lesson"
    : ["admin", "lessons", "progress", "lesson"].includes(initialShellParams.get("view"))
      ? initialShellParams.get("view")
      : "home";
  let completedOnly = initialShellParams.get("status") === "completed";
  let shellRestoring = false;
  let shellReady = false,
    shellPage = "home",
    shellRoute = "",
    lessonSearch = "";
  let shellSync = { state: "local", lastSync: 0, pending: 0 };
  const shellText = (en, es) => (lang() === "en" ? en : es);
  const shellTitles = {
    admin: ["Administration", "Administración"],
    home: ["Home", "Inicio"],
    lessons: ["Lessons", "Lecciones"],
    progress: ["Progress", "Progreso"],
    tutor: ["Tutor", "Tutor"],
  };
  const shellPaths = {
    admin: "M3 3.5h18v17H3zM3 9h18M10 9v11",
    home: "M3 10.5 12 3l9 7.5M5 9v11h5v-6h4v6h5V9",
    lessons:
      "M3 4.5c3.5-1 6.5-.4 9 1.4 2.5-1.8 5.5-2.4 9-1.4v14c-3-.8-6-.4-9 1.4-3-1.8-6-2.2-9-1.4zM12 6v13",
    progress: "M4 20h16M6 16v-4m6 4V5m6 11V9",
    tutor:
      "M21 12c0 4.5-4 8-9 8-1.3 0-2.5-.2-3.6-.6L4 21l1.1-4A7.3 7.3 0 0 1 3 12c0-4.4 4-8 9-8s9 3.6 9 8zM8 12h.01M12 12h.01M16 12h.01",
    python: "M8 6 2.5 12 8 18m8-12 5.5 6-5.5 6m-3-15-2 18",
    applied: "M4 5h6v5H4zm10 9h6v5h-6zM7 10v6h7m0-10h6m-3-3v6",
    business: "M3 8.5h18v12H3zm5 0V5h8v3.5M3 13c5 2 13 2 18 0m-10 0h2v3h-2z",
    agents: "M4 4h6v6H4zm10 10h6v6h-6zM4 15h5v5H4zm3-5v5m3-8h7v7",
    final: "M5 21V3m0 1c5-3 9 3 15 0l-2 4 2 4c-6 3-10-3-15 0",
    cloud:
      "M6.5 18a4.5 4.5 0 0 1-1-8.9A6.5 6.5 0 0 1 18 8.5a4.8 4.8 0 0 1 .3 9.5H6.5z",
  };
  function shellIcon(name) {
    return (
      '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="' +
      shellPaths[name] +
      '"/></svg>'
    );
  }
  function shellStats(list) {
    const count = countActivities(list);
    const done = list.reduce(
      (sum, l) =>
        sum + activities(l).filter((_, i) => saved.done[key(l, i)]).length,
      0,
    );
    return { done, count, percent: count ? (done * 100) / count : 0 };
  }
  function shellPercent(value) {
    return value.toLocaleString(lang() === "en" ? "en" : "es", {
      maximumFractionDigits: 1,
    });
  }
  function shellMeter(stats) {
    return (
      '<div class="shell-meter" role="progressbar" aria-valuenow="' +
      stats.done +
      '" aria-valuemin="0" aria-valuemax="' +
      stats.count +
      '" aria-label="' +
      shellText("Activities completed", "Actividades completadas") +
      '"><i style="width:' +
      stats.percent +
      '%"></i></div>'
    );
  }
  function shellStatusText() {
    const labels = {
      local: ["Sign in", "Iniciar sesión"],
      offline: ["Offline", "Sin conexión"],
      pending: ["Changes to sync", "Cambios por sincronizar"],
      syncing: ["Syncing…", "Sincronizando…"],
      synced: ["Cloud synced", "Sincronización al día"],
      conflict: ["Review changes", "Revisar cambios"],
      error: ["Check cloud connection", "Revisar conexión a la nube"],
    };
    return shellText(...(labels[shellSync.state] || labels.local));
  }
  function updateSyncBadge(status) {
    shellSync =
      typeof status === "string"
        ? { state: status }
        : status || { state: "local" };
    for (const badge of document.querySelectorAll("[data-sync-badge]")) {
      badge.dataset.state = shellSync.state;
      badge.querySelector("span").textContent = shellStatusText();
      badge.setAttribute("aria-label", shellStatusText());
      badge.title =
        shellSync.state === "local"
          ? shellStatusText()
          : shellSync.message ||
            shellText(
              "Open cloud progress settings",
              "Abrir el estado de sincronización",
            );
    }
    for (const card of document.querySelectorAll("[data-cloud-welcome]"))
      card.hidden = shellSync.state !== "local";
    for (const invite of document.querySelectorAll("[data-sync-invite]")) {
      invite.hidden = shellSync.state !== "local";
      invite.textContent = shellText(
        "Sign in to save your progress across devices.",
        "Inicia sesión para guardar tu progreso entre dispositivos.",
      );
    }
    for (const info of document.querySelectorAll("[data-sync-time]")) {
      const last = Number(shellSync.lastSync);
      info.textContent = last
        ? shellText("Last sync: ", "Última sincronización: ") +
          new Date(last).toLocaleString(lang() === "en" ? "en" : "es", {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })
        : "";
    }
  }
  function shellAccountButton() {
    return (
      '<button type="button" class="sync-control" data-sync-badge>' +
      shellIcon("cloud") +
      "<span></span></button>"
    );
  }
  function shellResume() {
    const l = lessons.find((item) => item.url === saved.lesson) || current;
    const i = Math.max(
      0,
      Math.min(Number(saved.steps[practiceId(l)]) || 0, activities(l).length - 1),
    );
    return { l, i, task: activities(l)[i] };
  }
  function shellResumeCard() {
    const { l, i } = shellResume(),
      route = routeOf(l),
      stat = shellStats([l]);
    return (
      '<article class="resume-card tone-' +
      route.id +
      '"><div class="resume-copy"><div class="resume-tag">' +
      shellIcon(route.id) +
      escapeHTML(shellText(...route.title)) +
      "</div><h2>" +
      pair(l.title, l.es.title) +
      "</h2><p>" +
      shellText("Exercise ", "Ejercicio ") +
      (i + 1) +
      " / " +
      activities(l).length +
      '</p><button type="button" class="resume-btn" data-shell-resume>' +
      shellText("Open exercise", "Abrir ejercicio") +
      '</button></div><div class="resume-graphic" aria-hidden="true"><div class="course-orbit"><div class="orbit-core">' +
      shellIcon(route.id) +
      '</div></div><div class="orbit-chips">' +
      Array.from(
        { length: Math.min(10, stat.count) },
        (_, j) =>
          '<i class="' +
          (saved.done[key(l, j)] ? "filled" : j === i ? "at" : "") +
          '"></i>',
      ).join("") +
      "</div></div></article>"
    );
  }
  function shellRouteCard(r) {
    const stat = shellStats(r.lessons);
    return (
      '<button class="path-tile tone-' +
      r.id +
      '" data-shell-route="' +
      r.id +
      '"><span class="path-symbol">' +
      shellIcon(r.id) +
      "</span><strong>" +
      pair(...r.title) +
      "</strong><small>" +
      r.lessons.length +
      " " +
      shellText("lessons", "lecciones") +
      " · " +
      stat.count +
      " " +
      shellText("activities", "actividades") +
      "</small>" +
      shellMeter(stat) +
      "</button>"
    );
  }
  const film = "https://www.youtube.com/watch?v=ygXn5nV5qFc";
  function courseSources(routeId) {
    const targets = {
      python: ["semana-0", "Python in 11 study blocks", "Python en 11 bloques de estudio"],
      applied: ["semana-3", "Test what a model predicts", "Comprueba lo que predice un modelo"],
      business: ["semana-2", "Turn a procedure into a repeatable task", "Convierte un procedimiento en una tarea repetible"],
      agents: ["semana-1", "Connect your first tool", "Conecta tu primera herramienta"],
      final: ["semana-4", "Evaluate and adapt your assistant", "Evalúa y adapta tu asistente"],
    };
    const [anchor, en, es] = targets[routeId] || ["inicio", "Your first agent · Study plan", "Tu primer agente · Hoja de ruta"];
    return '<section class="study-guide roadmap-callout"><h2>' + shellText(en, es) +
      '</h2><p>' + shellText(
        "Start with Python foundations or go straight to the four-week agent workshop. Use each video and reading to make a decision and test a workflow.",
        "Empieza por Bases de Python o entra directamente en las cuatro semanas del taller de agentes. Aplica cada lectura y vídeo para tomar una decisión y poner a prueba un flujo.",
      ) + '</p><a href="/guia.html#' + anchor + '">' + shellText("Open the study plan (Spanish)", "Abrir la hoja de ruta") + ' →</a>' + (routeId === "final" ? ' <a class="project-route-link" href="/?case=automation-studio">' +
        shellText("Build your own automation", "Construye tu propia automatización") + ' →</a>' : '') + '</section>';
  }
  function timecode(seconds) {
    return new Date(seconds * 1000)
      .toISOString()
      .slice(11, 19)
      .replace(/^00:/, "");
  }
  function currentProjectWeek(lesson) {
    if (requestedProjectWeek) return requestedProjectWeek;
    try { return weekNumber(JSON.parse(saved.inputs[key(lesson,0)]).week) || 1; }
    catch { return 1; }
  }
  function readingGuide(lesson) {
    if (lesson.mode === "project") {
      const week = currentProjectWeek(lesson);
      const day = projectGuideDays[week - 1];
      const [slug, i] = guideDays[day];
      const assigned = lessons.find(l => l.url === "case:" + slug);
      const source = assigned?.study?.sources[assigned?.tasks?.[i]?.source] || lesson.study.sources[0];
      return '<section class="study-guide lesson-study"><h2>' + shellText("Before you practise · Week ", "Antes de practicar · Semana ") + week +
        '</h2><p>' + escapeHTML(shellText(source.focusEn,source.focusEs)) + '</p><div class="study-links"><a target="_blank" rel="noopener noreferrer" href="' +
        escapeHTML(source.url) + '">' + escapeHTML(shellText(source.en,source.es)) + ' ↗</a><a href="/guia.html#agentes-' + day + '">' +
        shellText("Open this study session", "Abrir esta sesión de la guía") + '</a></div></section>';
    }
    if (lesson?.study) {
      const study = lesson.study;
      const task = activities(lesson)[step];
      const translation = activities(lesson.es)[step];
      const link = (url, caption, video = false) =>
        '<a ' + (video ? 'data-study-video ' : '') + 'target="_blank" rel="noopener noreferrer" href="' +
        escapeHTML(url) + '">' + escapeHTML(caption) + '&nbsp;↗</a>';
      const source = lesson.mode === "decisions" ? study.sources[task.source] : null;
      const links = (source ? [source] : study.sources).map((item) => link(item.url, shellText(item.en, item.es)));
      if (lesson.agentVideo) {
        const [start, end] = lesson.agentVideo;
        links.push(link("https://www.youtube.com/watch?v=T1Lowy1mnEg&t=" + start + "s",
          shellText("Dave Ebbelaar · Watch memory", "Dave Ebbelaar · Ver memoria") + " · " + timecode(start) + "–" + timecode(end), true));
      }
      const guideDay = dayPractice && lesson.url === "case:" + dayPractice[0] && step === dayPractice[1] ? studyDay : study.day;
      if (guideDay) {
        const [week, day] = guideDay.split("-");
        if (lesson.mode === "decisions") links.push('<a data-entry="project" href="/?case=automation-studio&amp;week=' + week + '">' +
          shellText("Apply it to my project", "Aplicarlo a mi proyecto") + '</a>');
        links.push(link("/guia.html#agentes-" + guideDay,
          shellText("Workbook · week " + week + ", day " + day, "Guía · semana " + week + ", día " + day)));
      }
      return '<section class="study-guide lesson-study" aria-labelledby="studyHeading"><h2 id="studyHeading">' +
        shellText("Learn before you practice", "Aprende antes de practicar") +
        '</h2><p>' + (source ? pair(source.focusEn, source.focusEs) :
          escapeHTML(shellText(lesson.es.readingEn || lesson.intro, lesson.es.readingEs || lesson.es.intro))) +
        '</p><div class="study-links">' + links.join("") + '</div>' +
        (source && task.prep === task.prompt ? '' : '<p class="study-focus"><strong>' +
          shellText("For this exercise", "Para este ejercicio") + '</strong> ' +
          pair(task.prep || task.hint || task.name, translation.prep || translation.hint || translation.name) + '</p>') +
        '</section>';
    }
    const label = shellText,
      chapter = lesson?.video;
    const link = (url, text) =>
      '<a target="_blank" rel="noopener noreferrer" href="' +
      escapeHTML(url) +
      '">' +
      text +
      " ↗</a>";
    return (
      '<section class="study-guide"><strong>' +
      label(
        "Python foundations with Datalumina",
        "Bases de Python con Datalumina",
      ) +
      "</strong><p>" +
      (lesson?.url.endsWith("/installing-python-linux")
        ? label(
            "The video introduces installation here. Follow the Linux commands in the handbook, then return to practice.",
            "El vídeo introduce la instalación en este punto. Sigue los comandos de Linux en el manual y vuelve para practicar.",
          )
        : chapter
          ? label(
              "Watch this segment and read the matching handbook page. Then apply it in the exercise below.",
              "Mira este tramo y lee la página correspondiente del manual. Después aplica lo aprendido en el ejercicio de abajo.",
            )
          : label(
              "This entire path follows Dave Ebbelaar’s Python for AI course at Datalumina. Use the handbook and video alongside the exercises.",
              "Toda esta ruta sigue el curso Python for AI de Dave Ebbelaar, fundador de Datalumina. Usa el manual y el vídeo junto con los ejercicios.",
            )) +
      "</p><div>" +
      link(
        chapter ? film + "&t=" + chapter[0] + "s" : film,
        chapter
          ? label("Watch ", "Ver ") +
              timecode(chapter[0]) +
              " – " +
              timecode(chapter[1])
          : label("Full video · 5 h 15 min", "Vídeo completo · 5 h 15 min"),
      ) +
      link(
        lesson?.url || "https://python.datalumina.com/",
        chapter
          ? label("Read this handbook lesson", "Leer esta lección del manual")
          : "Datalumina Handbook",
      ) +
      "</div></section>"
    );
  }

  function pythonEntry() {
    const units = routes.find(r => r.id === "python").lessons;
    return units.find(l => l.url === saved.lesson && activities(l).some((_, i) => !saved.done[key(l, i)]))
      || units.find(l => activities(l).some((_, i) => !saved.done[key(l, i)])) || units[0];
  }
  function entryChoices() {
    const project = lessons.find(l => l.url === projectLesson), python = pythonEntry();
    const hasProject = !!(saved.inputs[key(project,0)] || saved.inputs[project.url + "#0"]);
    const card = (href, path, title, detail) => '<a class="entry-choice" href="' + href + '" data-entry="' + path +
      '"><strong>' + title + ' →</strong><span>' + detail + '</span></a>';
    return '<section class="entry-block"><h2 class="sub-title">' + shellText("Choose your starting point", "Elige por dónde empezar") +
      '</h2><div class="entry-choices">' +
      card("/?lesson=" + encodeURIComponent(new URL(python.url).pathname.slice(1)), "python", shellText("Learn Python", "Aprender Python"),
        shellText("Follow the video and practise in the browser.", "Sigue el vídeo y practica en el navegador.")) +
      card("/?case=automation-studio" + (hasProject ? "" : "&amp;week=1"), "project",
        hasProject ? shellText("Continue my no-code project", "Retomar mi proyecto sin código") : shellText("Start my no-code project", "Empezar mi proyecto sin código"),
        shellText("Choose a task and improve the same automation over four weeks.", "Elige una tarea y mejora la misma automatización durante cuatro semanas.")) + '</div></section>';
  }
  function shellHome() {
    const stat = shellStats(lessons);
    return (
      '<div class="shell-title"><h1>' +
      (workspaceCatalog
        ? workspaceCatalog.name
        : shellText("Python & AI agents", "Python y agentes de IA")) +
      '</h1></div>' + entryChoices() + '<div class="home-lead">' + (saved.lesson ? '<section><h2 class="sub-title">' +
      shellText(
        saved.lesson ? "Continue learning" : "Start here",
        saved.lesson ? "Continúa tu práctica" : "Empieza aquí",
      ) +
      "</h2>" +
      shellResumeCard() + '</section>' : '') +
      '<section class="overview-wrap"><h2 class="sub-title">' +
      shellText("Your progress", "Tu progreso") +
      '</h2><div class="overview-card"><strong>' +
      shellPercent(stat.percent) +
      "<small>%</small></strong>" +
      shellMeter(stat) +
      "<p>" +
      stat.done +
      " / " +
      stat.count +
      " " +
      shellText("activities completed", "actividades completadas") +
      '</p><button type="button" class="shell-link" data-shell-open="progress">' +
      shellText("View progress", "Ver progreso") +
      "</button></div></section></div>" +
      courseSources() +
      '<section class="shell-block"><h2 class="sub-title">' +
      shellText("Learning paths", "Rutas de aprendizaje") +
      '</h2><div class="path-grid">' +
      routes.map(shellRouteCard).join("") +
      "</div></section>"
    );
  }
  function shellProgress() {
    const stat = shellStats(lessons),
      resume = shellResume();
    const historical = lessons.filter(l => l.mode === "decisions").reduce((n, l) => {
      for (let i = 0; i < l.legacyCount; i++) if (saved.done[l.url + "#" + i]) n++;
      return n;
    }, 0);
    const items = routes
      .map((r) => {
        const t = shellStats(r.lessons);
        return (
          '<button type="button" class="route-progress tone-' +
          r.id +
          '" data-shell-route="' +
          r.id +
          '"><span class="path-symbol">' +
          shellIcon(r.id) +
          "</span><span><strong>" +
          escapeHTML(shellText(...r.title)) +
          "</strong>" +
          shellMeter(t) +
          "</span><small>" +
          t.done +
          " / " +
          t.count +
          "</small></button>"
        );
      })
      .join("");
    return (
      '<div class="shell-title"><h1>' +
      shellText("Your progress", "Tu progreso") +
      '</h1></div><div class="progress-banner"><div><span>' +
      shellText("Overall progress", "Avance total") +
      "</span><strong>" +
      shellPercent(stat.percent) +
      "%</strong>" +
      shellMeter(stat) +
      "<p>" +
      stat.done +
      " / " +
      total +
      " " +
      shellText("activities completed", "actividades completadas") +
      (historical ? "</p><p>" + shellText("Activities saved from the previous edition", "Actividades guardadas de la edición anterior") + " · " + historical : "") +
      '</p></div><div class="progress-return"><span>' +
      shellText("Current lesson", "Lección actual") +
      "</span><b>" +
      escapeHTML(shellText(resume.l.title, resume.l.es.title)) +
      "</b><small>" +
      shellText("Exercise ", "Ejercicio ") +
      (resume.i + 1) +
      " / " +
      activities(resume.l).length +
      '</small><button data-shell-resume type="button">' +
      shellText("Resume", "Retomar") +
      '</button></div></div><section class="shell-block"><h2 class="sub-title">' +
      shellText("By learning path", "Por ruta") +
      '</h2><div class="route-bars">' +
      items +
      '</div></section><section class="sync-card"><div><h2>' +
      shellText("Cloud progress", "Progreso en la nube") +
      "</h2><small data-sync-time></small><p data-sync-invite hidden></p></div>" +
      shellAccountButton() +
      "</section>"
    );
  }
  const lessonStateLabels = {
    complete: ["Completed", "Completada"],
    partial: ["In progress", "En curso"],
    pending: ["Pending", "Pendiente"],
  };
  function lessonProgress(l) {
    const tasks = activities(l);
    const count = tasks.length;
    const done = tasks.filter((_, i) => saved.done[key(l, i)]).length;
    return {
      done,
      count,
      state: done === count ? "complete" : done ? "partial" : "pending",
    };
  }
  function shellLessonRow(l, { done, count, state }) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "catalog-lesson";
    b.dataset.progress = state;
    const group = escapeHTML(shellText(l.group, groupES[l.group] || l.group));
    const label = shellText(...lessonStateLabels[state]);
    const counter = shellText(
      done + " of " + count + " exercises",
      done + " de " + count + " ejercicios",
    );
    b.innerHTML =
      '<span class="catalog-mark" aria-hidden="true"></span>' +
      '<span class="catalog-copy"><strong>' +
      pair(l.title, l.es.title) +
      "</strong><small>" +
      group +
      "</small></span>" +
      '<span class="catalog-status"><b>' +
      label +
      "</b><small>" +
      counter +
      "</small></span>";
    b.onclick = () => {
      selectLesson(l);
      $("title").focus({ preventScroll: true });
    };
    return b;
  }
  function shellLessonResults() {
    const results = $("lessonResults");
    if (!results) return;
    const q = norm(lessonSearch.trim());
    const route = routes.find((r) => r.id === shellRoute);
    results.replaceChildren();
    if (route)
      results.insertAdjacentHTML(
        "beforeend",
        courseSources(route.id),
      );
    if (!route && !q && !completedOnly) {
      const grid = document.createElement("div");
      grid.className = "path-grid";
      grid.innerHTML = routes.map(shellRouteCard).join("");
      results.append(grid);
      return;
    }
    const matches = (route ? route.lessons : courseOrder)
      .filter(
        (l) =>
          !q ||
          norm(
            [
              l.title,
              l.es.title,
              l.group,
              groupES[l.group],
              l.intro,
              l.es.intro,
            ].join(" "),
          ).includes(q),
      )
      .map((lesson) => ({ lesson, progress: lessonProgress(lesson) }));
    const completed = matches.filter(
      (row) => row.progress.state === "complete",
    );
    const visible = completedOnly ? completed : matches;
    const heading = document.createElement("h2");
    heading.className = "catalog-heading";
    heading.textContent =
      (route ? shellText(...route.title) : shellText("Lessons", "Lecciones")) +
      " · " +
      shellText(
        completed.length + " of " + matches.length + " completed",
        completed.length + " de " + matches.length + " completadas",
      );
    results.append(heading);
    if (!visible.length) {
      const p = document.createElement("p");
      p.textContent = completedOnly
        ? shellText(
            "No completed lessons match these filters.",
            "Ninguna lección completada coincide con estos filtros.",
          )
        : shellText(
            "Try another search or change the path.",
            "Prueba otra búsqueda o cambia la ruta.",
          );
      results.append(p);
      return;
    }
    const list = document.createElement("div");
    list.className = "catalog-results";
    for (const { lesson, progress } of visible)
      list.append(shellLessonRow(lesson, progress));
    results.append(list);
  }
  function shellLessons() {
    return (
      '<div class="shell-title"><h1>' +
      shellText("Lessons", "Lecciones") +
      '</h1></div><div class="catalog-tools"><input type="search" id="catalogSearch" aria-label="' +
      shellText("Search lessons", "Buscar lecciones") +
      '" placeholder="' +
      shellText("Find a lesson or topic…", "Busca una lección o un tema…") +
      '"><select id="catalogFilter" aria-label="' +
      shellText("Filter by path", "Filtrar por ruta") +
      '"><option value="">' +
      shellText("All paths", "Todas las rutas") +
      "</option>" +
      routes
        .map(
          (r) =>
            '<option value="' +
            r.id +
            '">' +
            escapeHTML(shellText(...r.title)) +
            "</option>",
        )
        .join("") +
      '</select></div><label class="catalog-completed"><input type="checkbox" id="completedOnly">' +
      shellText("Completed only", "Solo completadas") +
      '</label><section id="lessonResults"></section>'
    );
  }
  function renderShellContent() {
    const view = $("shellContent");
    if (!shellReady || shellPage === "lesson") return;
    if (shellPage === "admin") {
      view.replaceChildren();
      if (!learner) {
        const title = document.createElement("h1");
        title.textContent = shellText(...shellTitles.admin);
        const signIn = document.createElement("button");
        signIn.className = "primary";
        signIn.type = "button";
        signIn.textContent = shellText("Sign in to administration", "Iniciar sesión en Administración");
        signIn.onclick = openProgressAccount;
        view.append(title, signIn);
        return;
      }
      if (!canReviewReports) return;
      import("./admin.js")
        .then(({ renderAdmin }) => {
          if (shellPage === "admin")
            renderAdmin(view, {
              t: shellText,
              canSponsor,
              request: (path, data) => cloudRequest(path, data, learner, 20000),
              showInvitations: (root) => ownerInvitations(root, true),
            });
        })
        .catch(() => {
          if (shellPage === "admin")
            view.textContent = shellText(
              "Reload to open administration.",
              "Recarga para abrir Administración.",
            );
        });
      return;
    }
    view.innerHTML =
      shellPage === "home"
        ? shellHome()
        : shellPage === "progress"
          ? shellProgress()
          : shellLessons();
    if (shellPage === "lessons") {
      $("completedOnly").checked = completedOnly;
      $("completedOnly").onchange = (e) => {
        completedOnly = e.target.checked;
        shellLessonResults();
        recordShellPage("lessons", true);
      };
      $("catalogSearch").value = lessonSearch;
      $("catalogFilter").value = shellRoute;
      $("catalogSearch").addEventListener("input", (e) => {
        lessonSearch = e.target.value;
        shellLessonResults();
        recordShellPage("lessons", false);
      });
      $("catalogFilter").addEventListener("change", (e) => {
        shellRoute = e.target.value;
        shellLessonResults();
        recordShellPage("lessons", true);
      });
      shellLessonResults();
    }
    updateSyncBadge(shellSync);
  }
  let feedbackCount = null;
  let feedbackDraft = null;
  let feedbackView = 0;
  const resumeFeedbackKey = "virbloc.learn.resumeFeedback";

  function updateInboxLabel() {
    $("feedbackInbox").hidden = !canReviewReports;
    $("feedbackInbox").textContent =
      shellText("Reports received", "Avisos recibidos") +
      (feedbackCount === null ? "" : " (" + feedbackCount + ")");
  }

  function feedbackContext() {
    return shellPage === "lesson"
      ? {
          lesson: shellAddress("lesson", current, "https://learn.virbloc.com/")
            .search,
          title: shellText(current.title, current.es.title),
        }
      : { lesson: "", title: "" };
  }

  function showFeedbackDialog(inbox) {
    feedbackView++;
    $("feedbackCompose").hidden = inbox;
    $("feedbackReceived").hidden = !inbox;
    $("feedbackHeading").textContent = inbox
      ? shellText("Reports received", "Avisos recibidos")
      : shellText("Report a problem", "Avisar de un error");
    $("feedbackClose").setAttribute("aria-label", shellText("Close", "Cerrar"));
    $("feedbackStatus").textContent = "";
    if (!$("feedbackDialog").open) $("feedbackDialog").showModal();
  }

  function openFeedbackForm() {
    const context = feedbackContext();
    if (
      !feedbackDraft ||
      feedbackDraft.lesson !== context.lesson ||
      feedbackDraft.title !== context.title
    )
      feedbackDraft = { ...context, message: "", nonce: null };
    $("feedbackTopic").textContent = context.title;
    $("feedbackGuest").hidden = Boolean(learner);
    $("feedbackForm").hidden = !learner;
    label(
      "feedbackPrivacy",
      "Your report goes privately to the course team.",
      "Tu aviso llega en privado al equipo del curso.",
    );
    label(
      "feedbackSignIn",
      "Sign in with email",
      "Iniciar sesión con mi correo",
    );
    label(
      "feedbackLabel",
      "What needs correcting?",
      "¿Qué habría que corregir?",
    );
    label(
      "feedbackSubmit",
      "Send to the course team",
      "Enviar al equipo del curso",
    );
    label(
      "feedbackGitHub",
      "Open a public issue on GitHub ↗",
      "Abrir un aviso público en GitHub ↗",
    );
    $("feedbackMessage").value = feedbackDraft.message;
    $("feedbackMessage").disabled = $("feedbackSubmit").disabled = Boolean(
      feedbackDraft.sending,
    );
    showFeedbackDialog(false);
    if (feedbackDraft.sending)
      $("feedbackStatus").textContent = shellText("Sending…", "Enviando…");
    (learner ? $("feedbackMessage") : $("feedbackSignIn")).focus();
  }

  async function submitFeedback(event) {
    event.preventDefault();
    const draft = feedbackDraft;
    if (!draft || !learner || $("feedbackSubmit").disabled) return;
    const message = $("feedbackMessage").value.trim();
    if (!message) {
      $("feedbackStatus").textContent = shellText(
        "Describe the problem first.",
        "Escribe el error que encontraste.",
      );
      $("feedbackMessage").focus();
      return;
    }
    draft.nonce ??= crypto.randomUUID();
    draft.sending = true;
    const isDraftVisible = () =>
      feedbackDraft === draft &&
      $("feedbackDialog").open &&
      !$("feedbackCompose").hidden;
    $("feedbackMessage").disabled = $("feedbackSubmit").disabled = true;
    $("feedbackStatus").textContent = shellText("Sending…", "Enviando…");
    try {
      const { id } = await cloudRequest(
        "/feedback",
        {
          lesson: draft.lesson,
          title: draft.title,
          nonce: draft.nonce,
          message,
        },
        learner,
        15000,
      );
      if (canReviewReports) void refreshFeedbackCount();
      if (isDraftVisible()) {
        $("feedbackForm").hidden = true;
        $("feedbackStatus").textContent =
          shellText(
            "Report received by the course team",
            "El equipo del curso recibió tu aviso",
          ) +
          " (#" +
          id +
          ").";
        $("feedbackClose").focus();
      }
      if (feedbackDraft === draft) feedbackDraft = null;
    } catch (error) {
      if (isDraftVisible()) $("feedbackStatus").textContent = error.message;
    } finally {
      draft.sending = false;
      if (isDraftVisible())
        $("feedbackMessage").disabled = $("feedbackSubmit").disabled = false;
    }
  }

  async function refreshFeedbackCount() {
    try {
      const { count } = await cloudRequest(
        "/feedback/inbox",
        { countOnly: true },
        learner,
        15000,
      );
      feedbackCount = count;
      updateInboxLabel();
    } catch {
      /* The inbox also retrieves the current count when opened. */
    }
  }

  async function readFeedback(before) {
    const view = feedbackView;
    const more = $("feedbackMore");
    const rows = $("feedbackRows");
    more.disabled = true;
    $("feedbackStatus").textContent = shellText(
      "Loading reports…",
      "Cargando avisos…",
    );
    try {
      const page = await cloudRequest(
        "/feedback/inbox",
        { before },
        learner,
        15000,
      );
      if (view !== feedbackView) return;
      if (!before) rows.replaceChildren();
      feedbackCount = page.count;
      updateInboxLabel();
      for (const report of page.reports) {
        const item = document.createElement("article");
        const heading = tutorElement(
          report.lesson ? "a" : "strong",
          report.title || shellText("General feedback", "Aviso general"),
        );
        if (report.lesson) heading.href = report.lesson;
        const date = tutorElement(
          "small",
          "#" +
            report.id +
            " · " +
            new Date(report.created).toLocaleString(
              lang() === "en" ? "en" : "es",
            ),
        );
        const done = tutorElement(
          "button",
          shellText("Mark reviewed", "Marcar como revisado"),
        );
        done.type = "button";
        done.onclick = async () => {
          done.disabled = true;
          try {
            await cloudRequest(
              "/feedback/review",
              { id: report.id },
              learner,
              15000,
            );
            if (view === feedbackView) await openFeedbackInbox();
          } catch (error) {
            if (view === feedbackView)
              $("feedbackStatus").textContent = error.message;
            done.disabled = false;
          }
        };
        item.append(heading, date, tutorElement("p", report.message), done);
        rows.append(item);
      }
      more.hidden = page.next === null;
      more.onclick = () => readFeedback(page.next);
      label("feedbackMore", "Load more reports", "Ver más avisos");
      $("feedbackStatus").textContent = rows.childElementCount
        ? ""
        : shellText(
            "No reports are waiting for review.",
            "No hay avisos pendientes.",
          );
    } catch (error) {
      if (view !== feedbackView) return;
      $("feedbackStatus").textContent = error.message;
      more.hidden = false;
      label("feedbackMore", "Try again", "Volver a intentar");
      more.onclick = () => readFeedback(before);
    } finally {
      if (view === feedbackView) more.disabled = false;
    }
  }

  async function openFeedbackInbox() {
    if (!canReviewReports) return;
    $("feedbackRows").replaceChildren();
    $("feedbackMore").hidden = true;
    showFeedbackDialog(true);
    await readFeedback();
  }

  function initFeedback() {
    $("contribute").onclick = openFeedbackForm;
    $("feedbackInbox").onclick = openFeedbackInbox;
    $("feedbackClose").onclick = () => $("feedbackDialog").close();
    $("feedbackDialog").onclose = () => {
      feedbackView++;
    };
    $("feedbackForm").onsubmit = submitFeedback;
    $("feedbackMessage").oninput = (event) => {
      feedbackDraft.message = event.target.value;
      feedbackDraft.nonce = null;
    };
    $("feedbackSignIn").onclick = async () => {
      try {
        const client = await clerkReady;
        if (!client) throw Error();
        try {
          sessionStorage.setItem(
            resumeFeedbackKey,
            JSON.stringify({
              lesson: feedbackContext().lesson,
              at: Date.now(),
            }),
          );
        } catch {}
        $("feedbackDialog").close();
        client.openSignIn();
      } catch {
        openFeedbackForm();
        $("feedbackStatus").textContent = shellText(
          "Sign-in is unavailable. Try again shortly.",
          "El inicio de sesión no está disponible. Inténtalo de nuevo en un momento.",
        );
      }
    };
    if (canReviewReports) void refreshFeedbackCount();
    if (learner) {
      try {
        const pending = JSON.parse(sessionStorage.getItem(resumeFeedbackKey));
        sessionStorage.removeItem(resumeFeedbackKey);
        if (
          pending &&
          Date.now() - pending.at < 600000 &&
          pending.lesson === feedbackContext().lesson
        )
          openFeedbackForm();
      } catch {}
    }
  }

  function updateContributionLink() {
    const link = $("contribute");
    const inLesson = shellPage === "lesson";
    const container = inLesson
      ? document.querySelector("#lessonView .tabs")
      : $("contributionFooter");
    if (link.parentElement !== container) container.append(link);

    const issue = new URL(newIssueURL);
    const titles = inLesson && publicLessonTitles.get(current.url);
    if (titles) {
      const lessonURL = shellAddress(
        "lesson", current, "https://learn.virbloc.com/",
      );
      issue.searchParams.set(
        "title", shellText("Lesson", "Lección") + " · " + shellText(...titles),
      );
      issue.searchParams.set(
        "body",
        lessonURL.href + "\n\n" +
          shellText("What needs correcting?", "¿Qué habría que corregir?") + "\n\n",
      );
    }
    $("feedbackGitHub").href = issue.href;
    label("contributeLabel", "Contribute", "Contribuir");
    link.title = shellText(
      "Report a problem to the course team",
      "Avisar de un error al equipo del curso",
    );
    updateInboxLabel();
  }
  function shellNavState() {
    if (!shellReady) return;
    updateContributionLink();
    for (const b of $("globalNav").querySelectorAll("button")) {
      const name = b.dataset.dest,
        active = name === (shellPage === "lesson" ? "lessons" : shellPage);
      if (active) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
      const title = shellText(...shellTitles[name]);
      if (b.dataset.label !== title || !b.querySelector("svg")) {
        b.innerHTML = shellIcon(name) + "<span>" + title + "</span>";
        b.dataset.label = title;
      }
      b.setAttribute("aria-label", title);
    }
    const bread = $("shellBreadcrumb");
    bread.textContent =
      shellPage === "lesson"
        ? shellText(...routeOf(current).title)
        : shellText(...shellTitles[shellPage]);
  }
  function shellAddress(page, lesson = current, base = location.href) {
    const url = new URL(base);
    for (const k of ["case", "lesson", "guideDay", "week", "view", "path", "q", "status"])
      url.searchParams.delete(k);
    if (page === "lesson") {
      if (isCase(lesson)) {
        url.searchParams.set("case", lesson.url.slice(5));
        if (lesson.mode === "project" && requestedProjectWeek) url.searchParams.set("week", requestedProjectWeek);
      }
      else
        url.searchParams.set(
          "lesson",
          new URL(lesson.url).pathname.replace(/^\/+/, ""),
        );
    } else if (page !== "home") {
      url.searchParams.set("view", page);
      if (page === "lessons" && shellRoute)
        url.searchParams.set("path", shellRoute);
      if (page === "lessons" && completedOnly)
        url.searchParams.set("status", "completed");
      if (page === "lessons" && lessonSearch)
        url.searchParams.set("q", lessonSearch);
    }
    return url;
  }
  function recordShellPage(page, push) {
    if (location.protocol === "file:" || shellRestoring) return;
    const target = shellAddress(page);
    history[
      push && target.href !== location.href ? "pushState" : "replaceState"
    ]({ virblocScreen: page, virblocLesson: current.url }, "", target);
  }
  function setShellPage(page, focus = false, push = true) {
    if (page === "admin" && learner && !canReviewReports) page = "home";
    shellPage = page;
    if (!shellReady) return;
    tracker?.set(
      page === "lesson" ? practiceId(current) : "",
      page === "lesson" ? step : 0,
    );
    if (!$("guide").hidden) toggleGuide(false);
    $("side").classList.remove("show");
    document.body.dataset.screen = page;
    $("lessonView").hidden = page !== "lesson";
    $("shellView").hidden = page === "lesson";
    recordShellPage(page, push);
    renderShellContent();
    shellNavState();
    window.scrollTo(0, 0);
    if (focus) {
      const h = document.querySelector(
        page === "lesson" ? "#title" : "#shellView h1",
      );
      if (h) {
        h.tabIndex = -1;
        h.focus({ preventScroll: true });
      }
    }
  }
  function showShellLesson() {
    if (shellReady) setShellPage("lesson");
  }
  function refreshShell() {
    if (!shellReady) return;
    shellNavState();
    if (shellPage === "lessons") shellLessonResults();
    else if (shellPage === "home" || shellPage === "progress")
      renderShellContent();
  }
  function initSidebar(mobile) {
    const grip = $("sidebarGrip"),
      toggle = $("sidebarToggle"),
      body = document.body;
    const storeKey = "virbloc.learn.sidebar.v1";
    let prefs = {};
    try {
      const savedPanel = JSON.parse(localStorage.getItem(storeKey));
      if (savedPanel && typeof savedPanel === "object") prefs = savedPanel;
    } catch {}
    let drag = null;
    function persist() {
      try {
        localStorage.setItem(storeKey, JSON.stringify(prefs));
      } catch {}
    }
    function limits() {
      const viewport = document.documentElement.clientWidth;
      return mobile.matches
        ? {
            key: "mobile",
            min: 190,
            max: Math.max(190, viewport - 28),
            initial: Math.min(310, Math.round(viewport * 0.86)),
          }
        : {
            key: "desktop",
            min: 200,
            max: Math.max(200, Math.min(460, viewport - 610)),
            initial: 246,
          };
    }
    function setWidth(value) {
      const { key, min, max, initial } = limits();
      const width = Math.round(
        Math.max(min, Math.min(max, Number.isFinite(value) ? value : initial)),
      );
      body.style.setProperty("--" + key + "-panel", width + "px");
      grip.setAttribute("aria-valuemin", min);
      grip.setAttribute("aria-valuemax", max);
      grip.setAttribute("aria-valuenow", width);
      return width;
    }
    function refresh() {
      const hidden = prefs.closed === true;
      body.classList.toggle("panel-closed", hidden);
      toggle.setAttribute("aria-expanded", String(!hidden));
      toggle.title = hidden
        ? shellText("Show sidebar", "Mostrar barra lateral")
        : shellText("Hide sidebar", "Ocultar barra lateral");
      toggle.setAttribute("aria-label", toggle.title);
      grip.setAttribute(
        "aria-label",
        shellText("Sidebar width", "Ancho de la barra lateral"),
      );
      grip.title = shellText(
        "Drag to resize, or use the left and right arrow keys",
        "Arrastra para ajustar el ancho o usa las flechas izquierda y derecha",
      );
      setWidth(prefs[limits().key]);
    }
    toggle.onclick = () => {
      prefs.closed = !prefs.closed;
      refresh();
      persist();
    };
    grip.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      e.preventDefault();
      grip.focus({ preventScroll: true });
      grip.setPointerCapture(e.pointerId);
      drag = {
        id: e.pointerId,
        x: e.clientX,
        width: $("side").getBoundingClientRect().width,
        key: limits().key,
      };
      body.classList.add("sizing-sidebar");
    };
    grip.onpointermove = (e) => {
      if (drag?.id === e.pointerId && drag.key === limits().key)
        setWidth(drag.width + e.clientX - drag.x);
    };
    function stopDrag(e) {
      if (drag?.id !== e.pointerId) return;
      if (e.type === "pointerup" && drag.key === limits().key) {
        prefs[drag.key] = setWidth(drag.width + e.clientX - drag.x);
        persist();
      }
      drag = null;
      body.classList.remove("sizing-sidebar");
      refresh();
    }
    grip.onpointerup =
      grip.onpointercancel =
      grip.onlostpointercapture =
        stopDrag;
    grip.onkeydown = (e) => {
      const { min, max, key } = limits(),
        width = Number(grip.getAttribute("aria-valuenow"));
      const positions = {
        ArrowLeft: width - 16,
        ArrowRight: width + 16,
        Home: min,
        End: max,
      };
      if (!Object.hasOwn(positions, e.key)) return;
      e.preventDefault();
      prefs[key] = setWidth(positions[e.key]);
      persist();
    };
    window.addEventListener("resize", () => {
      if (!drag) refresh();
    });
    $("lang").addEventListener("change", refresh);
    refresh();
  }
  function initShell() {
    if (shellReady) return;
    shellReady = true;
    const nav = $("globalNav"),
      side = $("side"),
      brand = side.querySelector(".brand");
    if (canReviewReports) {
      const admin = document.createElement("button");
      admin.type = "button";
      admin.dataset.dest = "admin";
      nav.append(admin);
    }
    const mobile = matchMedia("(max-width:850px)");
    initSidebar(mobile);
    // Keep the selected language readable in the narrow toolbar.
    function locateNav() {
      if (mobile.matches) document.body.append(nav);
      else brand.after(nav);
      $("lang").querySelector('option[value="both"]').textContent =
        mobile.matches ? "EN + ES" : "English + Español";
    }
    $("reading").open = !mobile.matches;
    locateNav();
    mobile.addEventListener("change", locateNav);
    nav.addEventListener("click", (e) => {
      const dest = e.target.closest("[data-dest]")?.dataset.dest;
      if (!dest || dest === "tutor") return;
      if (dest === "lessons") {
        shellRoute = "";
        lessonSearch = "";
        completedOnly = false;
      }
      setShellPage(dest, true);
    });
    document.addEventListener("click", (e) => {
      const b = e.target.closest(
        "[data-shell-open],[data-shell-resume],[data-shell-route],[data-sync-badge],[data-entry]",
      );
      if (!b) return;
      if (b.dataset.entry) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
        e.preventDefault();
        if (b.dataset.entry === "python") selectLesson(pythonEntry());
        else selectLesson(lessons.find(l => l.url === projectLesson), true, 0, weekNumber(new URL(b.href).searchParams.get("week")));
        return;
      }
      if (b.matches("[data-sync-badge]")) {
        if (typeof openProgressAccount === "function") openProgressAccount();
        return;
      }
      if (b.matches("[data-shell-resume]")) {
        selectLesson(shellResume().l);
        return;
      }
      if (b.dataset.shellRoute) {
        shellRoute = b.dataset.shellRoute;
        lessonSearch = "";
        completedOnly = false;
        setShellPage("lessons", true);
        return;
      }
      if (b.dataset.shellOpen) setShellPage(b.dataset.shellOpen, true);
    });
    $("lang").addEventListener("change", () => {
      renderShellContent();
      shellNavState();
    });
    new MutationObserver(shellNavState).observe($("guide"), {
      attributes: true,
      attributeFilter: ["hidden"],
    });
    if (typeof progressSyncStatus === "function")
      shellSync = progressSyncStatus();
    shellRoute = initialShellParams.get("path") || "";
    lessonSearch = initialShellParams.get("q") || "";
    setShellPage(initialShellPage, false, false);
    window.addEventListener("popstate", (event) => {
      const url = new URL(location.href),
        target = lessonFromURL(url);
      const dest = target
        ? "lesson"
        : event.state?.virblocScreen || url.searchParams.get("view") || "home";
      if (!["lesson", "lessons", "progress", "home", "admin"].includes(dest))
        return;
      shellRestoring = true;
      try {
        if (dest === "lessons") {
          completedOnly = url.searchParams.get("status") === "completed";
          shellRoute = url.searchParams.get("path") || "";
          lessonSearch = url.searchParams.get("q") || "";
        }
        if (dest === "lesson") {
          const l =
            target ||
            lessons.find((item) => item.url === event.state?.virblocLesson);
          if (l?.mode === "project") {
            requestedProjectWeek = weekNumber(url.searchParams.get("week"));
            selectLesson(l, false, undefined, requestedProjectWeek);
          } else if (l && l !== current) selectLesson(l);
        }
        setShellPage(dest);
      } finally {
        shellRestoring = false;
      }
    });
  }

  // Only course fields listed here leave the device. Session credentials and conversations are separate.
  const progressMaps = [
    "done",
    "drafts",
    "inputs",
    "answers",
    "checks",
    "predictions",
    "trials",
    "steps",
  ];
  const progressScalars = ["lesson", "language"];
  let progressView = new Map();
  let progressStarted = false;
  let waitingForProjectPull = Boolean(learner && navigator.onLine && !saved._progressV1?.syncedAt);
  function finishProjectRestore() {
    if (!waitingForProjectPull) return;
    waitingForProjectPull = false;
    if (current.mode === "project" && tab === "practice") render();
  }
  let progressJob;
  let progressTimer;
  let progressError = "";
  let progressSessionSeen = "";
  let progressPullRequested = false;
  let progressRetries = 0;
  let progressEditVersion = 0;
  let lastForegroundEvent = 0;
  const uploadDelay = 3000;
  const retryDelays = [5000, 30000];
  const progressLessonIds = new Set(lessons.map((l) => l.url));
  const progressLengths = new Map();
  for (const lesson of lessons) {
    progressLengths.set(lesson.url, lesson.legacyCount ?? activities(lesson).length);
    progressLengths.set(practiceId(lesson), activities(lesson).length);
  }
  const progressTaskIds = new Set(
    [...progressLengths].flatMap(([id, length]) => Array.from({ length }, (_, i) => id + "#" + i)),
  );
  const predictionIds = new Set(lessons.flatMap(l => activities(l).flatMap((task, i) =>
    Array.isArray(task.options) ? [key(l,i)] : [])));
  const progressSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function progressPart(id) {
    const colon = id.indexOf(":");
    return colon === -1 ? [id, ""] : [id.slice(0, colon), id.slice(colon + 1)];
  }
  function progressKnownKey(id) {
    const [name, item] = progressPart(id);
    if (!item) return id === name && progressScalars.includes(name);
    if (name === "trials") return trialKeys.has(item);
    if (name === "predictions") return predictionIds.has(item);
    if (name === "steps") return progressLengths.has(item);
    return progressMaps.includes(name) && progressTaskIds.has(item);
  }
  function progressValid(id, value) {
    const [name, item] = progressPart(id);
    if (name === "lesson") return !item && progressLessonIds.has(value);
    if (name === "language")
      return !item && ["both", "es", "en"].includes(value);
    if (name === "steps")
      return (
        progressLengths.has(item) &&
        Number.isSafeInteger(value) &&
        value >= 0 &&
        value < progressLengths.get(item)
      );
    if (name === "trials") return trialKeys.has(item) && typeof value === "string";
    if (name === "predictions") return predictionIds.has(item) && validPrediction(value);
    if (!progressTaskIds.has(item)) return false;
    if (name === "done") return value === true || (item === projectProgress + "#0" && value === false);
    if (name === "checks")
      return (
        value &&
        ["correct", "incorrect", "error"].includes(value.status) &&
        Number.isSafeInteger(value.at) &&
        value.at > 0
      );
    if (name === "answers")
      return (
        value &&
        Number.isInteger(value.choice) &&
        value.choice >= 0 &&
        value.choice <= 20 &&
        typeof value.checked === "boolean"
      );
    return (
      (name === "drafts" || name === "inputs") && typeof value === "string"
    );
  }
  function progressFields(data) {
    const fields = new Map();
    for (const name of progressScalars)
      if (progressValid(name, data[name])) fields.set(name, data[name]);
    for (const name of progressMaps)
      for (const [item, value] of Object.entries(data[name] || {})) {
        const id = name + ":" + item;
        if (progressValid(id, value)) fields.set(id, value);
      }
    return fields;
  }
  function progressPut(data, id, value) {
    const [name, item] = progressPart(id);
    const object = item ? data[name] : data,
      field = item || name;
    if (value === null) delete object[field];
    else object[field] = value;
  }
  function progressGet(data, id) {
    const [name, item] = progressPart(id);
    return item ? data[name][item] : data[name];
  }
  function readyProgress(data) {
    for (const name of progressMaps) data[name] ||= {};
    if (!data._progressV1) {
      data._progressV1 = {
        cursor: 0,
        versions: {},
        dirty: {},
        conflicts: {},
        syncedAt: 0,
      };
      for (const id of progressFields(data).keys())
        data._progressV1.dirty[id] = true;
    }
    return data;
  }
  function progressDisk() {
    try {
      const existing = localStorage.getItem(storageKey);
      if (existing && !storageFailed)
        return readyProgress(JSON.parse(existing));
    } catch {}
    return readyProgress(structuredClone(saved));
  }
  function writeProgress(data) {
    readyProgress(data);
    try {
      localStorage.setItem(storageKey, JSON.stringify(data));
      storageFailed = false;
    } catch {
      storageFailed = true;
    }
    saved = data;
    progressView = progressFields(saved);
  }
  function progressNotify() {
    if (typeof updateSyncBadge === "function")
      updateSyncBadge(progressSyncStatus());
  }
  function progressSyncStatus() {
    const m = saved._progressV1 || {};
    const pending = Object.keys(m.dirty || {}).length,
      conflicts = Object.keys(m.conflicts || {}).length;
    let state = "synced",
      message = "";
    if (storageFailed) {
      state = "error";
      message = tx(
        "Device storage unavailable",
        "Almacenamiento local no disponible",
      );
    } else if (!progressCredential()) {
      state = "local";
      message = tx("Saved on this device", "Guardado en este dispositivo");
    } else if (!navigator.onLine) {
      state = "offline";
      message = tx(
        "Offline · saved on device",
        "Sin conexión · guardado en el dispositivo",
      );
    } else if (conflicts) {
      state = "conflict";
      message = tx("Review two versions", "Revisa las dos versiones");
    } else if (progressJob && (pending || !m.syncedAt)) {
      state = "syncing";
      message = tx("Syncing…", "Sincronizando…");
    } else if (progressError) {
      state = "error";
      message = tx("Sync pending", "Sincronización pendiente");
    } else if (pending || !m.syncedAt) {
      state = "pending";
      message = tx("Waiting to sync", "Pendiente de sincronizar");
    } else message = tx("Saved to cloud", "Guardado en la nube");
    return { state, message, lastSync: m.syncedAt || 0, pending, conflicts };
  }
  function scheduleProgress(delay) {
    clearTimeout(progressTimer);
    if (progressStarted && progressCredential() && navigator.onLine)
      progressTimer = setTimeout(runQueuedProgress, delay);
  }
  function requestProgressPull(delay = 0) {
    progressPullRequested = true;
    progressRetries = 0;
    scheduleProgress(delay);
  }
  function saveProgressLocally() {
    if (!progressStarted) {
      writeProgress(readyProgress(saved));
      return;
    }
    const values = progressFields(saved),
      data = progressDisk(),
      m = data._progressV1;
    let changed = false;
    for (const [id, value] of values) {
      if (progressSame(value, progressView.get(id))) continue;
      changed = true;
      progressPut(data, id, value);
      if (m.conflicts[id] && progressSame(m.conflicts[id].value, value)) {
        delete m.conflicts[id];
        delete m.dirty[id];
      } else m.dirty[id] = true;
    }
    if (!changed) return;
    progressEditVersion++;
    writeProgress(data);
    progressNotify();
    progressRetries = 0;
    scheduleProgress(progressPullRequested ? 0 : uploadDelay);
  }
  function refreshProgressView(before) {
    const next = progressView;
    const changed = (id) => !progressSame(before.get(id), next.get(id));
    if (
      before.size === next.size &&
      ![...next].some(([id, value]) => !progressSame(value, before.get(id)))
    )
      return;
    if (typeof updateProgress === "function") updateProgress();
    if (typeof showNav === "function") showNav();
    if (!document.getElementById("workspace")) return;
    const id = key();
    if (
      (current.mode === "project" ? changed("inputs:" + id) || changed("inputs:" + current.url + "#0") ||
        trialNames.some(name => changed("trials:" + trialKey(name))) || changed("language") : changed("predictions:" + id) ? true : current.mode === "decisions"
        ? ["answers", "inputs", "checks", "done", "language"].some((field) => changed(field === "language" ? field : field + ":" + id))
        : !current.tasks && changed("answers:" + id)) &&
      tab === "practice" &&
      typeof render === "function"
    ) {
      render();
      return;
    }
    const reasoning = $("decisionNote");
    if (reasoning && changed("drafts:" + id) && reasoning.value !== (saved.drafts[id] || "")) {
      const start = reasoning.selectionStart, end = reasoning.selectionEnd;
      reasoning.value = saved.drafts[id] || "";
      reasoning.setSelectionRange(start, end);
    }
    const code = document.getElementById("code"),
      input = document.getElementById("stdin");
    if (code && changed("drafts:" + id)) {
      const start = code.selectionStart,
        end = code.selectionEnd;
      code.value = saved.drafts[id] ?? current.tasks[step].starter;
      code.setSelectionRange(start, end);
      code.onscroll?.();
      if (typeof updateProgramInput === "function") updateProgramInput(code);
    }
    if (input && changed("inputs:" + id)) input.value = saved.inputs[id] || "";
    if (
      current.tasks && current.mode !== "decisions" &&
      tab === "practice" &&
      (changed("checks:" + id) || changed("done:" + id)) &&
      typeof renderSavedCheck === "function"
    )
      renderSavedCheck();
    if (changed("language") && typeof applyLanguage === "function") {
      applyLanguage();
      if (typeof renderGuide === "function") renderGuide();
    }
  }
  // A server revision applies to exactly one key. Preserve incompatible offline work for review.
  function mergeProgressRecord(data, record) {
    const { key: id, value, rev } = record,
      m = data._progressV1;
    if (!Number.isSafeInteger(rev) || rev <= (m.versions[id] || 0)) return;
    if (value === null ? !progressKnownKey(id) : !progressValid(id, value))
      return;
    m.versions[id] = rev;
    const local = progressGet(data, id);
    if (!m.dirty[id] || progressSame(local, value)) {
      progressPut(data, id, value);
      delete m.dirty[id];
      delete m.conflicts[id];
      return;
    }
    const [name] = progressPart(id);
    if (["drafts", "inputs", "answers", "predictions", "trials"].includes(name)) {
      m.conflicts[id] = { value, rev };
    } else {
      // Navigation is a shared resume pointer; use the last accepted position on concurrent changes.
      progressPut(data, id, value);
      delete m.dirty[id];
      delete m.conflicts[id];
    }
  }
  function progressReadCommit(change) {
    const old = progressView,
      data = progressDisk();
    change(data, data._progressV1);
    writeProgress(data);
    refreshProgressView(old);
  }
  function progressBatch(data) {
    const m = data._progressV1,
      result = [];
    let bytes = 20;
    for (const id of Object.keys(m.dirty)) {
      if (m.conflicts[id]) continue;
      const value = progressGet(data, id);
      if (!progressValid(id, value)) continue;
      const valueBytes = new TextEncoder().encode(JSON.stringify(value)).length;
      // Keep oversized content on the device. Other exercises must still synchronize.
      if (valueBytes > 128 * 1024) continue;
      const change = { key: id, value, base: m.versions[id] || 0 };
      const length = valueBytes + id.length + 90;
      if (result.length >= 32 || bytes + length > 240 * 1024) break;
      result.push(change);
      bytes += length;
    }
    return result;
  }
  function runQueuedProgress(flushEdits = false) {
    const session = progressCredential();
    if (progressJob || !progressStarted || !session || !navigator.onLine)
      return progressJob;
    const pull = progressPullRequested;
    if (!pull && !progressBatch(progressDisk()).length) return;
    progressPullRequested = false;
    progressJob = exchangeProgress(session, pull, flushEdits).finally(() => {
      progressJob = null;
      progressNotify();
      if (session !== progressCredential()) {
        if (progressCredential()) requestProgressPull();
        return;
      }
      const pending = progressBatch(progressDisk()).length > 0;
      if (progressError) {
        if (pull) progressPullRequested = true;
        if (pending && progressRetries < retryDelays.length)
          scheduleProgress(retryDelays[progressRetries++]);
      } else if (progressPullRequested || pending) {
        scheduleProgress(progressPullRequested ? 0 : uploadDelay);
      }
    });
    progressNotify();
    return progressJob;
  }
  async function syncProgressNow() {
    if (progressJob) await progressJob;
    clearTimeout(progressTimer);
    progressPullRequested = true;
    progressRetries = 0;
    return runQueuedProgress(true);
  }
  async function exchangeProgress(session, pull, flushEdits) {
    try {
      let more = pull;
      while (more && session === progressCredential()) {
        const since = progressDisk()._progressV1.cursor;
        const page = await cloudRequest(
          "/progress/read",
          { since },
          session,
          18000,
        );
        if (session !== progressCredential()) return;
        progressReadCommit((data, m) => {
          for (const record of page.records) mergeProgressRecord(data, record);
          m.cursor = Math.max(m.cursor, page.cursor);
        });
        more = page.hasMore;
      }
      if (pull) finishProjectRestore();
      while (session === progressCredential()) {
        const batch = progressBatch(progressDisk());
        if (!batch.length) break;
        const editVersion = progressEditVersion;
        const sent = new Map(batch.map((c) => [c.key, c.value]));
        const res = await cloudRequest(
          "/progress/write",
          { changes: batch },
          session,
          18000,
        );
        if (session !== progressCredential()) return;
        progressReadCommit((data, m) => {
          for (const rec of res.applied) {
            if ((m.versions[rec.key] || 0) > rec.rev) continue;
            m.versions[rec.key] = rec.rev;
            if (progressSame(progressGet(data, rec.key), sent.get(rec.key))) {
              delete m.dirty[rec.key];
              delete m.conflicts[rec.key];
            }
          }
          for (const rec of res.conflicts) {
            // The service can also report that a previously known record is absent.
            if (rec.rev === 0 && rec.value === null) {
              const expected = batch.find(
                (change) => change.key === rec.key,
              )?.base;
              if (expected === m.versions[rec.key]) delete m.versions[rec.key];
            } else mergeProgressRecord(data, rec);
          }
        });
        if (
          res.conflicts.length &&
          progressSame(batch, progressBatch(progressDisk()))
        ) {
          throw Error(
            tx(
              "Cloud progress changed. Retrying shortly.",
              "El progreso en la nube cambió. Volveremos a intentarlo.",
            ),
          );
        }
        // New typing during a background upload gets its own pause before the next upload.
        if (!flushEdits && editVersion !== progressEditVersion) break;
      }
      if (session === progressCredential()) {
        progressReadCommit((data, m) => {
          m.syncedAt = Date.now();
        });
        progressError = "";
        progressRetries = 0;
      }
    } catch (err) {
      if (session === progressCredential())
        progressError = String(err.message || err);
      if (pull) finishProjectRestore();
    }
  }
  function progressAuthChanged() {
    if (!window.virblocProgressStarted) return;
    const session = progressCredential();
    if (session === progressSessionSeen) return;
    progressSessionSeen = session;
    progressError = "";
    progressNotify();
    lastForegroundEvent = Date.now();
    requestProgressPull();
  }
  function initProgressSync() {
    if (progressStarted) return;
    progressStarted = true;
    window.virblocProgressStarted = true;
    writeProgress(progressDisk());
    window.addEventListener("storage", (event) => {
      if (event.key === "virbloc.learn.cloud.progress.session") {
        progressAuthChanged();
        return;
      }
      if (event.key !== storageKey) return;
      const old = progressView;
      saved = progressDisk();
      progressView = progressFields(saved);
      refreshProgressView(old);
      progressNotify();
    });
    window.addEventListener("online", () => {
      progressNotify();
      requestProgressPull();
    });
    window.addEventListener("offline", () => { finishProjectRestore(); progressNotify(); });
    function resumeProgress() {
      if (document.hidden || Date.now() - lastForegroundEvent < 1000) return;
      lastForegroundEvent = Date.now();
      requestProgressPull(150);
    }
    window.addEventListener("focus", resumeProgress);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) resumeProgress();
      else if (progressBatch(progressDisk()).length) {
        clearTimeout(progressTimer);
        void runQueuedProgress();
      }
    });
    progressNotify();
    progressAuthChanged();
  }
  async function openProgressAccount() {
    if (!progressCredential()) {
      try {
        const client = await clerkReady;
        client.openSignIn();
      } catch {
        alert(
          shellText(
            "Sign-in is unavailable. Your progress is saved on this device.",
            "El acceso no está disponible. Tu progreso se guarda en este dispositivo.",
          ),
        );
      }
      return;
    }
    const dialog = document.createElement("dialog");
    dialog.className = "progress-account";
    const element = (tag, text) => {
      const node = document.createElement(tag);
      node.textContent = text;
      return node;
    };
    const action = (text, fn) => {
      const b = element("button", text);
      b.type = "button";
      b.onclick = fn;
      return b;
    };
    function paint() {
      dialog.replaceChildren();
      const meta = saved._progressV1,
        status = progressSyncStatus();
      const title = element(
        "h2",
        tx("Your cloud progress", "Tu progreso en la nube"),
      );
      dialog.append(title);
      dialog.append(element("p", status.message));
      if (meta.syncedAt)
        dialog.append(
          element(
            "p",
            tx("Last sync", "Última sincronización") +
              " · " +
              new Date(meta.syncedAt).toLocaleString(),
          ),
        );
      for (const [id, other] of Object.entries(meta.conflicts)) {
        const [name, item] = progressPart(id),
          split = item.lastIndexOf("#");
        const target = item.slice(0, split);
        const lesson = lessons.find((l) => l.url === target || practiceId(l) === target);
        const [position, trial] = item.slice(split + 1).split("/");
        const idx = Number(position);
        const trialName = {normal:tx("Usual case", "Caso habitual"), boundary:tx("Boundary case", "Caso límite"), missing:tx("Missing data", "Dato ausente")}[trial];
        const exercise = lesson ? activities(lesson)[idx] : null,
          esExercise = lesson ? activities(lesson.es)[idx] : null;
        const box = document.createElement("section");
        box.append(
          element(
            "h3",
            lesson
              ? tx(lesson.title, lesson.es.title) + " · " + (trialName || (idx + 1))
              : item,
          ),
        );
        box.append(
          element(
            "p",
            tx(
              "Both devices changed this answer. Choose which version to keep.",
              "Ambos dispositivos cambiaron esta respuesta. Elige la versión que quieres conservar.",
            ),
          ),
        );
        for (const [remote, value] of [
          [false, progressGet(saved, id)],
          [true, other.value],
        ]) {
          const title = remote
            ? tx("Cloud version", "Versión de la nube")
            : tx("This device", "Este dispositivo");
          const display =
            value === null
              ? tx("Removed", "Eliminada")
              : name === "answers" && exercise
                ? tx(
                    exercise.options[value.choice],
                    esExercise.options[value.choice],
                  )
                : name === "predictions" ? value.text : String(value);
          box.append(
            element("strong", title),
            element("pre", display),
            action(
              remote
                ? tx("Keep cloud version", "Conservar la nube")
                : tx("Keep this version", "Conservar esta versión"),
              () => {
                const before = progressView,
                  data = progressDisk(),
                  m = data._progressV1;
                if (m.conflicts[id]?.rev === other.rev) {
                  if (remote) {
                    progressPut(data, id, other.value);
                    delete m.dirty[id];
                  }
                  delete m.conflicts[id];
                  writeProgress(data);
                  refreshProgressView(before);
                  progressRetries = 0;
                  scheduleProgress(0);
                  progressNotify();
                }
                paint();
              },
            ),
          );
        }
        dialog.append(box);
      }
      const oversized = Object.keys(meta.dirty).filter(
        (id) =>
          new TextEncoder().encode(JSON.stringify(progressGet(saved, id)))
            .length >
          128 * 1024,
      );
      if (oversized.length)
        dialog.append(
          element(
            "p",
            tx(
              "A draft exceeds 128 KiB. Shorten it to sync.",
              "Un borrador supera los 128 KiB. Acórtalo para sincronizarlo.",
            ),
          ),
        );
      if (progressError) dialog.append(element("p", progressError));
      dialog.append(
        action(tx("Sync now", "Sincronizar ahora"), async () => {
          await syncProgressNow();
          paint();
        }),
        action(tx("Sign out", "Cerrar sesión"), () => {
          dialog.close();
          clerk.signOut();
        }),
        action(tx("Close", "Cerrar"), () => dialog.close()),
      );
    }
    paint();
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
  }

  function updateProgress() {
    const n = lessons.reduce(
      (sum, l) =>
        sum + activities(l).filter((_, i) => saved.done[key(l, i)]).length,
      0,
    );
    $("count").textContent =
      n +
      " / " +
      total +
      " " +
      tx("overall", "en total") +
      (storageFailed ? " · session only" : "");
    $("bar").style.width = (100 * n) / total + "%";
    refreshShell();
  }
  function showNav(scroll = false) {
    const nav = $("nav"),
      query = $("search").value.toLowerCase().trim();
    const pool = query ? courseOrder : routeOf(current).lessons;
    const previousScroll = nav.scrollTop;
    nav.replaceChildren();
    const matches = pool.filter(
      (l) =>
        !query ||
        [
          l.title,
          l.es.title,
          l.group,
          groupES[l.group],
          l.intro,
          l.es.intro,
          ...routeOf(l).title,
        ]
          .join(" ")
          .toLowerCase()
          .includes(query),
    );
    $("sideTitle").textContent = query
      ? shellText("Search results", "Resultados")
      : shellText(...routeOf(current).title);
    for (const group of new Set(matches.map((l) => l.group))) {
      const items = matches.filter((l) => l.group === group);
      const d = document.createElement("details");
      d.name = "side-topic";
      d.open = group === current.group || !!query;
      if (query) d.removeAttribute("name");
      d.dataset.group = group;
      const summary = document.createElement("summary");
      const groupLessons = pool.filter((l) => l.group === group);
      const finished = groupLessons.filter((l) =>
        activities(l).every((_, i) => saved.done[key(l, i)]),
      ).length;
      const groupProgress = tx(
        finished + " of " + groupLessons.length + " lessons completed",
        finished + " de " + groupLessons.length + " lecciones completadas",
      );
      summary.innerHTML =
        '<span class="index-name">' +
        pair(group, groupES[group]) +
        '</span><span class="index-count">' +
        finished +
        "/" +
        groupLessons.length +
        "</span>";
      summary.setAttribute(
        "aria-label",
        tx(group, groupES[group]) + ". " + groupProgress,
      );
      summary.title = groupProgress;
      d.append(summary);
      for (const l of items) {
        const b = document.createElement("button");
        b.type = "button";
        const { state } = lessonProgress(l);
        b.dataset.progress = state;
        const status = tx(...lessonStateLabels[state]);
        b.innerHTML =
          '<span class="index-name">' +
          pair(l.title, l.es.title) +
          '</span><span class="index-mark" aria-hidden="true"></span>';
        b.setAttribute("aria-label", tx(l.title, l.es.title) + ". " + status);
        b.title = status;
        if (l === current) {
          b.className = "active";
          b.setAttribute("aria-current", "page");
        }
        b.onclick = () => {
          $("search").value = "";
          selectLesson(l);
          $("side").classList.remove("show");
          $("title").focus({ preventScroll: true });
        };
        d.append(b);
      }
      nav.append(d);
    }
    if (!nav.children.length)
      nav.textContent = tx("No lessons found.", "No se encontraron lecciones.");
    nav.scrollTop = previousScroll;
    const active = nav.querySelector(".active");
    if (active && !query && nav.clientHeight) {
      const box = active.getBoundingClientRect(),
        bounds = nav.getBoundingClientRect();
      if (scroll || box.top < bounds.top || box.bottom > bounds.bottom)
        nav.scrollTop +=
          box.top - bounds.top - (nav.clientHeight - box.height) / 2;
    }
  }
  function selectLesson(l, recordVisit = true, requestedStep, projectWeek) {
    if (l.mode !== "project" || l !== current || projectWeek) requestedProjectWeek = weekNumber(projectWeek);
    current = l;
    step = Math.min(requestedStep ?? (saved.steps[practiceId(l)] || 0), activities(l).length - 1);
    if (requestedStep !== undefined) saved.steps[practiceId(l)] = step;
    if (recordVisit) showShellLesson();
    tab = "practice";
    if (recordVisit) {
      saved.lesson = l.url;
      save();
    }
    render();
    window.scrollTo(0, 0);
  }
  let runVersion = 0;
  function stop() {
    runVersion++;
    clearTimeout(timer);
    if (worker) worker.terminate();
    worker = null;
  }
  function changeStep(i) {
    step = i;
    if (shellPage === "lesson") tracker?.set(practiceId(current), step);
    choice = null;
    saveExercise();
    render();
  }
  function actionButtons() {
    return (
      '<div class="taskselect"><span class="micro">Exercise ' +
      String(step + 1).padStart(2, "0") +
      " / " +
      String(activities(current).length).padStart(2, "0") +
      '</span><div class="stepper"><button id="prev" aria-label="Previous exercise">‹</button><button id="next" aria-label="Next exercise">›</button></div></div>'
    );
  }
  function wireSteps() {
    const n = activities(current).length;
    $("prev").disabled = step === 0;
    $("next").disabled = step === n - 1;
    $("prev").onclick = () => changeStep(step - 1);
    $("next").onclick = () => changeStep(step + 1);
  }
  function batchModel() {
    const model = document.createElement("section");
    model.className = "batchmodel";
    model.innerHTML =
      '<div class="micro">Interactive example</div><h2>Build a batch</h2><label>Training images <output id="imageCount">29</output><input type="range" min="0" max="36" value="29" id="sampleCount"></label><label>Batch size <output id="sizeValue">6</output><input type="range" min="1" max="10" value="6" id="batchSize"></label><div id="batchDrawing" aria-hidden="true"></div><p id="batchText" aria-live="polite"></p>';
    $("workspace").prepend(model);
    function draw() {
      const count = Number($("sampleCount").value),
        size = Number($("batchSize").value);
      $("imageCount").textContent = count;
      $("sizeValue").textContent = size;
      $("batchText").textContent =
        count +
        " // " +
        size +
        " = " +
        Math.floor(count / size) +
        " " +
        tx("full batches", "lotes completos") +
        ". " +
        count +
        " % " +
        size +
        " = " +
        (count % size) +
        " " +
        tx("images left over", "imágenes sobrantes") +
        ".";
      const drawing = $("batchDrawing");
      drawing.replaceChildren();
      for (let start = 0; start < count; start += size) {
        const group = document.createElement("span");
        group.className = count - start < size ? "partial" : "";
        for (let i = 0; i < Math.min(size, count - start); i++)
          group.append(document.createElement("i"));
        drawing.append(group);
      }
    }
    $("sampleCount").oninput = draw;
    $("batchSize").oninput = draw;
    draw();
  }
  function render() {
    closeWord();
    renderBase();
    applyLanguage();
    renderGuide();
  }
  function renderQuizState() {
    const task = activities(current)[step],
      answer = saved.answers[key()],
      verified = answer?.checked && answer.choice === task.answer;
    const msg = $("message"),
      button = $("check");
    button.disabled = choice === null;
    if (!verified)
      button.textContent = shellText("Check answer", "Comprobar respuesta");
    else if (step + 1 < activities(current).length)
      button.textContent = shellText(
        "Next exercise →",
        "Siguiente ejercicio →",
      );
    else if (courseOrder.at(-1) === current)
      button.textContent = shellText("View progress →", "Ver progreso →");
    else button.textContent = shellText("Next lesson →", "Siguiente lección →");
    msg.replaceChildren();
    delete msg.dataset.result;
    if (answer?.checked) {
      msg.dataset.result = verified ? "correct" : "incorrect";
      const heading = document.createElement("strong");
      heading.textContent = verified
        ? shellText("Correct", "Correcto")
        : shellText("Try again", "Inténtalo de nuevo");
      const why = document.createElement("div");
      why.innerHTML = pair(task.why, activities(current.es)[step].why);
      msg.append(heading, why);
    }
    button.onclick = () => {
      if (verified) {
        if (step + 1 < activities(current).length) {
          changeStep(step + 1);
          const heading = $("workspace").querySelector("h2");
          heading.tabIndex = -1;
          heading.focus();
        } else $("nextlesson").click();
        return;
      }
      if (choice === null) return;
      tracker?.action(choice === task.answer ? "pass" : "miss");
      saved.answers[key()] = { choice, checked: true };
      saveExercise();
      if (choice === task.answer) complete();
      renderQuizState();
    };
  }
  function workflowState(task) {
    try {
      const state = JSON.parse(saved.inputs[key()]);
      if (Array.isArray(state.order) && state.order.length <= task.options.length &&
          new Set(state.order).size === state.order.length &&
          state.order.every(i => Number.isInteger(i) && i >= 0 && i < task.options.length)) return state;
    } catch { /* An unfinished workflow starts empty. */ }
    return { order: [], checked: false };
  }
  function predictionReleased(task) {
    const entry = saved.predictions[key()];
    if (entry) return entry.revealed && !!entry.text.trim();
    return !!(saved.done[key()] || Number.isInteger(saved.answers[key()]?.choice) ||
      (task.kind === "sequence" && workflowState(task).order.length));
  }
  function predictionGate(task) {
    const id = key(), open = predictionReleased(task), box = $("prediction");
    $("answerChoices").hidden = !open;
    box.replaceChildren();
    const entry = saved.predictions[id];
    if (open) {
      if (entry?.text) {
        const name = document.createElement("strong"), response = document.createElement("p");
        name.textContent = shellText("Your first response", "Tu primera respuesta");
        response.textContent = entry.text;
        box.append(name, response);
      }
      return true;
    }
    const label = document.createElement("label"), field = document.createElement("textarea"), reveal = document.createElement("button");
    label.htmlFor = "firstResponse";
    label.textContent = task.kind === "sequence"
      ? shellText("Before seeing the steps, how would you do this in your own words?", "Antes de ver los pasos, ¿cómo lo harías con tus palabras?")
      : shellText("What would you answer before seeing the options?", "¿Qué responderías antes de ver las opciones?");
    field.id = "firstResponse"; field.rows = 3; field.maxLength = 1200; field.value = entry?.text || "";
    reveal.type = "button"; reveal.className = "primary"; reveal.id = "revealOptions";
    reveal.textContent = shellText("Compare with the options", "Comparar con las opciones");
    reveal.disabled = !field.value.trim();
    field.oninput = () => {
      saved.predictions[id] = {text:field.value, revealed:false};
      reveal.disabled = !field.value.trim(); saveExercise();
    };
    reveal.onclick = () => {
      if (!field.value.trim()) return;
      saved.predictions[id] = {text:field.value.trim(), revealed:true};
      saveExercise(); render();
      $("answerChoices").querySelector("button:not(:disabled)")?.focus();
    };
    box.append(label, field, reveal);
    return false;
  }
  function renderDecision(task, translated) {
    const card = $("workspace").querySelector(".decision-card");
    card.querySelector("h2").innerHTML = pair(task.name, translated.name);
    $("decisionPrompt").innerHTML = pair(task.prompt, translated.prompt);
    if (!predictionGate(task)) return;
    const sequence = task.kind === "sequence";
    const state = sequence ? workflowState(task) : (saved.answers[key()] || {});
    const ready = sequence ? state.order.length === task.order.length : Number.isInteger(state.choice);
    const correct = ready && (sequence ? task.order.every((id, i) => state.order[i] === id) : state.choice === task.answer);
    const verified = state.checked && correct;
    function store(next) {
      if (sequence) saved.inputs[key()] = JSON.stringify(next);
      else saved.answers[key()] = next;
      saveExercise();
      renderDecision(task, translated);
    }
    const box = $("decisionOptions");
    box.replaceChildren();
    task.options.forEach((option, i) => {
      const button = document.createElement("button");
      button.type = "button";
      button.innerHTML = pair(option, translated.options[i]);
      if (sequence) button.disabled = state.order.includes(i);
      else button.setAttribute("aria-pressed", String(state.choice === i));
      button.onclick = () => {
        store(sequence ? { order: [...state.order, i], checked: false } : { choice: i, checked: false });
        const target = sequence ? box.querySelector("button:not(:disabled)") || $("check") : box.children[i];
        target.focus({ preventScroll: true });
      };
      box.append(button);
    });
    $("workflow").hidden = !sequence;
    if (sequence) {
      $("workflow").querySelector("h3").textContent = shellText("Your workflow", "Tu flujo de trabajo") +
        " · " + state.order.length + " / " + task.order.length;
      $("decisionOrder").replaceChildren(...state.order.map(i => {
        const li = document.createElement("li");
        li.innerHTML = pair(task.options[i], translated.options[i]);
        return li;
      }));
      label("undoStep", "Undo last step", "Deshacer el último paso");
      $("undoStep").disabled = state.order.length === 0;
      $("undoStep").onclick = () => {
        const removed = state.order.at(-1);
        store({ order: state.order.slice(0, -1), checked: false });
        box.children[removed].focus({ preventScroll: true });
      };
    }
    const msg = $("message");
    msg.replaceChildren();
    delete msg.dataset.result;
    if (state.checked) {
      msg.dataset.result = correct ? "correct" : "incorrect";
      const title = document.createElement("strong"), why = document.createElement("p");
      title.textContent = correct ? shellText("Decision supported", "Decisión fundamentada")
        : shellText("Reconsider your choice", "Revisa tu elección");
      if (sequence && !correct) {
        const i = task.order.findIndex((id, index) => state.order[index] !== id);
        why.innerHTML = pair(
          "Revisit step " + (i + 1) + ". What information or permission must be available before you can take that action?",
          "Vuelve al paso " + (i + 1) + ". ¿Qué información o permiso necesitas antes de poder realizar esa acción?"
        );
      } else why.innerHTML = pair(task.why, translated.why);
      msg.append(title, why);
    }
    const check = $("check");
    check.disabled = !ready;
    check.textContent = verified ? (step < activities(current).length - 1
      ? shellText("Next activity →", "Siguiente actividad →")
      : $("nextlesson").querySelector(".pager-label").textContent)
      : sequence ? shellText("Check workflow", "Comprobar el flujo") : shellText("Check decision", "Comprobar la decisión");
    check.onclick = () => {
      if (verified) {
        if (step === activities(current).length - 1) return $("nextlesson").click();
        changeStep(step + 1);
        const heading = $("workspace").querySelector("h2");
        heading.tabIndex = -1;
        heading.focus();
        return;
      }
      tracker?.action(correct ? "pass" : "miss");
      if (correct) complete();
      store({ ...state, checked: true });
    };
    const project = current.group === "Final challenges";
    card.querySelector(".reasoning summary").textContent = project ? shellText("Design your own case (optional)", "Diseña tu propio caso (opcional)")
      : shellText("Explain your reasoning (optional)", "Explica tu razonamiento (opcional)");
    const reflection = project ? [
      ["What question would you automate in your work? Name the source and the permission the assistant needs.", "¿Qué pregunta automatizarías en tu trabajo? Indica la fuente y el permiso que necesitaría el asistente."],
      ["Describe what starts your workflow, which tool it uses and when a person steps in.", "Describe qué inicia tu flujo, qué herramienta usa y cuándo interviene una persona."],
      ["Give one example, its expected outcome and a change that would make you stop the automation.", "Da un ejemplo, el resultado esperado y un cambio que te haría detener la automatización."],
    ][step] : ["Which fact or idea from the reading supports your decision?", "¿Qué dato del caso o idea de la lectura respalda tu decisión?"];
    label("decisionNoteLabel", ...reflection);
    const note = $("decisionNote");
    if (note.value !== (saved.drafts[key()] || "")) note.value = saved.drafts[key()] || "";
    note.oninput = () => { saved.drafts[key()] = note.value; saveExercise(); };
  }
  function renderBase() {
    stop();
    choice = null;
    const idx = lessons.indexOf(current);
    $("crumb").textContent = "Course / " + current.group;
    $("section").textContent =
      "Python for AI · Lesson " + String(idx + 1).padStart(2, "0");
    $("title").textContent = current.title;
    $("intro").textContent = current.intro;
    $("source").href = current.url;
    $("practice").classList.toggle("selected", tab === "practice");
    $("reference").classList.toggle("selected", tab === "reference");
    $("practice").setAttribute("aria-pressed", tab === "practice");
    $("reference").setAttribute("aria-pressed", tab === "reference");
    showNav();
    updateProgress();
    if (tab === "reference") {
      $("workspace").innerHTML =
        '<div class="card notes"><span class="micro">Concept reference</span><h2>What to remember</h2>' +
        current.notes
          .map((note) => "<article>" + escapeHTML(note) + "</article>")
          .join("") +
        "</div>";
      if (current.title === "Operators") batchModel();
      addVocabulary();
      return;
    }
    const task = activities(current)[step];
    if (current.mode === "project") {
      $("workspace").innerHTML = '<section class="card notes project-card"><h2></h2><div id="projectLab"></div></section>';
      return;
    }
    if (current.mode === "decisions") {
      $("workspace").innerHTML =
        '<section class="card notes decision-card">' + actionButtons() +
        '<h2></h2><p class="prompt" id="decisionPrompt"></p><div id="prediction" class="prediction"></div><div id="answerChoices" hidden><div id="decisionOptions" role="group" aria-labelledby="decisionPrompt"></div>' +
        '<div id="workflow" hidden><h3></h3><ol id="decisionOrder" aria-live="polite"></ol><button type="button" id="undoStep"></button></div>' +
        '<div class="quizmsg" id="message" aria-live="polite"></div><button type="button" class="primary quizcheck" id="check"></button>' +
        '<details class="reasoning"><summary></summary><label for="decisionNote" id="decisionNoteLabel"></label><textarea rows="3" maxlength="1200" id="decisionNote"></textarea></details></div></section>';
      wireSteps();
      return;
    }
    if (!current.tasks) {
      $("workspace").innerHTML =
        '<div class="card notes">' +
        actionButtons() +
        "<h2>" +
        escapeHTML(task.question) +
         '</h2><div id="prediction" class="prediction"></div><div id="answerChoices" hidden><div id="options"></div><div class="quizmsg" id="message" aria-live="polite"></div><button class="primary quizcheck" id="check">Check answer</button></div></div>';
      const previous = saved.answers[key()];
      choice = previous?.choice ?? null;
      if (!predictionReleased(task)) { wireSteps(); return; }
      for (const [i, opt] of task.options.entries()) {
        const b = document.createElement("button");
        b.className = "opt";
        b.textContent = opt;
        b.setAttribute("aria-pressed", String(choice === i));
        b.onclick = () => {
          choice = i;
          saved.answers[key()] = { choice: i, checked: false };
          saveExercise();
          [...$("options").children].forEach((x, j) =>
            x.setAttribute("aria-pressed", i === j),
          );
          renderQuizState();
        };
        $("options").append(b);
      }
      wireSteps();
      return;
    }
    $("workspace").innerHTML =
      '<div class="grid"><section class="card">' +
      actionButtons() +
      "<h2>" +
      escapeHTML(task.name) +
      '</h2><p class="prompt">' +
      escapeHTML(task.prompt) +
      '</p><div class="micro">Expected output</div><pre class="sample">' +
      escapeHTML(task.expected) +
      '</pre><details class="help"><summary>Get a hint</summary><p>' +
      escapeHTML(task.hint) +
      '</p></details><details class="help"><summary>See a solution</summary><pre class="sample">' +
      escapeHTML(task.solution) +
      "</pre><p>" +
      escapeHTML(task.why) +
      '</p></details></section><section class="editor"><div class="editorbar"><span class="file"><span class="pyicon">py</span>practice.py</span><button id="reset">Reset code</button></div><div class="codebox"><pre class="lines" id="lines" aria-hidden="true"></pre><span id="editorKeys" class="sr"></span><textarea id="code" aria-describedby="editorKeys" aria-label="Python code editor" spellcheck="false" autocapitalize="off" wrap="off"></textarea></div><div id="programInput" class="aux" hidden><label for="stdin"></label><input id="stdin" aria-describedby="inputHelp"><small id="inputHelp"></small></div><div class="actions"><button id="run" class="run">▷ Run code</button><button id="check" class="primary">Check output</button><button id="stop" class="soft" hidden>Stop</button></div><div class="console"><div class="consolehead">Terminal</div><pre id="output" aria-live="polite">Ready to run.</pre></div><p id="message" class="feedback" aria-live="polite"></p></section></div>';
    wireSteps();
    const code = $("code");
    code.value = saved.drafts[key()] ?? task.starter;
    function lines() {
      if ($("indentLevel")) indentInfo(code);
      $("lines").textContent = Array.from(
        { length: code.value.split("\n").length },
        (_, i) => i + 1,
      ).join("\n");
      $("lines").style.height = code.clientHeight + "px";
      $("lines").scrollTop = code.scrollTop;
    }
    lines();
    code.onscroll = lines;
    code.oninput = () => {
      lines();
      updateProgramInput(code);
      saved.drafts[key()] = code.value;
      saveExercise();
    };
    code.onkeydown = (e) => {
      if (e.key === "Tab" && !e.altKey && !e.metaKey && !e.ctrlKey) {
        if (
          e.shiftKey &&
          code.selectionStart === code.selectionEnd &&
          !code.value
            .slice(0, code.selectionStart)
            .split("\n")
            .pop()
            .startsWith(" ")
        )
          return;
        e.preventDefault();
        editIndent(code, e.shiftKey);
        code.oninput();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        $("run").focus();
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        const line = code.value.slice(0, code.selectionStart).split("\n").pop();
        const indent =
          line.match(/^ */)[0] +
          (line.split("#")[0].trimEnd().endsWith(":") ? "    " : "");
        if (indent) {
          e.preventDefault();
          code.setRangeText(
            "\n" + indent,
            code.selectionStart,
            code.selectionEnd,
            "end",
          );
          code.oninput();
          return;
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        if (!worker) execute(false);
      }
    };
    $("stdin").value = saved.inputs[key()] || "";
    $("stdin").oninput = () => {
      saved.inputs[key()] = $("stdin").value;
      saveExercise();
    };
    $("reset").onclick = () => {
      if (
        code.value !== task.starter &&
        confirm(
          tx(
            "Replace your code with the starter for this exercise?",
            "¿Reemplazar tu código por el código inicial de este ejercicio?",
          ),
        )
      ) {
        code.value = task.starter;
        code.oninput();
        $("output").textContent = tx(
          "Starter restored.",
          "Código inicial restaurado.",
        );
        $("message").textContent = "";
      }
    };
    $("run").onclick = () => execute(false);
    $("check").onclick = () => execute(true);
    $("stop").onclick = () => {
      stop();
      busy(false);
      $("output").textContent = tx(
        "Execution stopped. Your code is still here.",
        "Ejecución detenida. Tu código sigue aquí.",
      );
    };
    renderSavedCheck();
  }
  function renderSavedCheck() {
    const message = $("message");
    if (!message) return;
    const lastCheck = saved.checks[key()];
    message.classList.toggle(
      "error",
      Boolean(lastCheck && lastCheck.status !== "correct"),
    );
    if (lastCheck && lastCheck.status !== "correct")
      message.textContent =
        lastCheck.status === "error"
          ? tx(
              "Last check: Python error.",
              "Última comprobación: error de Python.",
            )
          : tx(
              "Last check: output differed.",
              "Última comprobación: la salida no coincidía.",
            );
    else if (saved.done[key()])
      message.textContent = tx(
        "Previously completed. Try a different input or a second approach.",
        "Ya lo completaste. Prueba con otro dato o con otro método.",
      );
  }
  function busy(value) {
    $("run").disabled = value;
    $("check").disabled = value;
    $("reset").disabled = value;
    $("stop").hidden = !value;
  }
  function complete() {
    saved.done[key()] = true;
    save();
    updateProgress();
    showNav();
  }
  async function execute(check) {
    stop();
    const task = current.tasks[step];
    if (!check) tracker?.action("run");
    busy(true);
    $("output").textContent = tx("Starting Python…", "Iniciando Python…");
    $("message").textContent = "";
    const version = runVersion;
    function fail(msg) {
      if (version !== runVersion) return;
      stop();
      busy(false);
      $("output").textContent = msg;
    }
    try {
      worker = new Worker("./python-worker.js");
      timer = setTimeout(
        () =>
          fail(
            "Python took too long to start. Try opening the file in Chrome or Firefox.",
          ),
        45000,
      );
      worker.onerror = (e) => fail("Python could not run. " + e.message);
      worker.onmessage = ({ data }) => {
        if (data.ready) {
          clearTimeout(timer);
          $("output").textContent = tx("Running…", "Ejecutando…");
          timer = setTimeout(
            () =>
              fail(
                "Stopped after 12 seconds. Check whether a loop can finish.",
              ),
            12000,
          );
          return;
        }
        stop();
        busy(false);
        const output = data.output.replace(/\r\n/g, "\n").replace(/\n$/, "");
        $("output").textContent =
          (output + (data.error ? "\n" + data.error : "")).trimEnd() ||
          tx("(No output)", "(Sin salida)");
        lastRuns.set(key(), {
          ...lastRuns.get(key()),
          output: output + (data.error ? "\n" + data.error : ""),
        });
        const m = $("message");
        m.classList.remove("error");
        if (check) {
          saved.checks[key()] = {
            status: data.error
              ? "error"
              : !data.truncated && output === task.expected
                ? "correct"
                : "incorrect",
            at: Date.now(),
          };
          tracker?.action(
            saved.checks[key()].status === "correct" ? "pass" : "miss",
          );
          saveExercise();
        }
        if (data.truncated) {
          m.classList.add("error");
          m.textContent = tx(
            "Output limit reached. Print fewer lines.",
            "Alcanzaste el límite de salida. Imprime menos líneas.",
          );
          return;
        }
        if (
          data.error &&
          /EOFError: EOF when reading a line/.test(data.error)
        ) {
          $("programInput").hidden = false;
          m.classList.add("error");
          m.textContent = shellText(
            "Enter a response above and run your program again.",
            "Escribe una respuesta arriba y vuelve a ejecutar el programa.",
          );
          return;
        }
        if (data.error) {
          m.classList.add("error");
          m.textContent = tx(
            "The last line names the error. Check the line number in practice.py.",
            "La última línea indica el error. Busca el número de línea en practice.py.",
          );
          return;
        }
        if (check) {
          if (output === task.expected) {
            complete();
            m.textContent =
              tx("Output matches.", "La salida coincide.") +
              " " +
              tx(task.why, activities(current.es)[step].why);
          } else {
            const want = task.expected.split("\n"),
              got = output.split("\n");
            let i = 0;
            while (i < want.length && i < got.length && got[i] === want[i]) i++;
            m.classList.add("error");
            m.textContent =
              i === want.length
                ? tx(
                    "Your program printed extra lines. Check print().",
                    "Tu programa imprimió líneas adicionales. Revisa print().",
                  )
                : tx("Check line", "Revisa la línea") +
                  " " +
                  (i + 1) +
                  ". " +
                  tx("Expected", "Se esperaba") +
                  " " +
                  JSON.stringify(want[i]) +
                  ". " +
                  tx("Received", "Se recibió") +
                  " " +
                  (i >= got.length
                    ? tx("no line", "ninguna línea")
                    : JSON.stringify(got[i])) +
                  ".";
          }
        }
      };
      lastRuns.set(key(), {
        code: $("code").value,
        output: "",
        message: tx("Running…", "Ejecutando…"),
      });
      worker.postMessage({ code: $("code").value, stdin: $("stdin").value });
    } catch (e) {
      fail("Unable to start Python. " + e.message);
    }
  }
  $("search").oninput = () => showNav();
  $("openmenu").onclick = () => {
    $("side").classList.add("show");
    showNav(true);
    if (matchMedia("(pointer: fine)").matches) $("search").focus();
    else $("closemenu").focus({ preventScroll: true });
  };
  $("closemenu").onclick = () => $("side").classList.remove("show");
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") $("side").classList.remove("show");
  });
  const vocabulary = [
    ["batch", "A group of items you process together."],
    ["remainder", "The amount left after you make all the full groups."],
    ["boundary", "The point where a rule starts or stops applying."],
    [
      "override",
      "To choose a different result even when the usual rule would give another one.",
    ],
    ["variable", "A name that refers to a value."],
    ["assign", "To give a name a value."],
    ["string", "A sequence of text characters."],
    ["integer", "A whole number, such as 7, 0, or -3."],
    ["float", "A number stored in floating-point form, such as 2.5."],
    ["whitespace", "Spaces, tabs, and line breaks in text."],
    ["indent", "To add space at the start of a line."],
    ["loop", "Instructions that repeat."],
    ["condition", "A test that decides which code runs."],
    [
      "index",
      "A position in a sequence. The first position in Python is zero.",
    ],
    ["key", "A value used to look up an entry in a dictionary."],
    ["argument", "A value you give a function when you call it."],
    ["return", "To give a result back to the caller."],
    ["instance", "An individual object created from a class."],
    ["inherit", "To receive behavior from a parent class."],
    ["exception", "A signal that interrupts normal execution."],
    ["path", "The location of a file or folder."],
    ["directory", "A folder that can contain files or other folders."],
    ["commit", "A saved snapshot in Git."],
    ["repository", "A project and the history of its changes."],
    ["stage", "In Git, to select a change for the next commit."],
    ["dependency", "A package that a project needs."],
    ["interpreter", "The program that runs your Python instructions."],
    ["environment", "The settings and tools available to a program."],
    ["request", "A message that asks a service for data or an action."],
    ["response", "The message a service sends back."],
    ["output", "The result a program produces."],
    ["input", "The data you give a program."],
  ];
  function addVocabulary() {
    const text = [
      current.intro,
      ...current.notes,
      ...activities(current).map((a) => a.prompt || a.question),
    ]
      .join(" ")
      .toLowerCase();
    const words = vocabulary
      .filter(([term]) =>
        new RegExp("\\b" + term + "(?:s|ed|ing)?\\b").test(text),
      )
      .slice(0, 6);
    if (!words.length) return;
    const box = document.createElement("details");
    box.className = "vocab";
    box.innerHTML =
      "<summary>English word bank</summary><dl>" +
      words
        .map(
          ([term, meaning]) => "<dt>" + term + "</dt><dd>" + meaning + "</dd>",
        )
        .join("") +
      "</dl>";
    $("workspace").append(box);
  }

  $("practice").onclick = () => {
    tab = "practice";
    render();
  };
  $("reference").onclick = () => {
    tracker?.action("notes");
    tab = "reference";
    render();
  };
  initProgressSync();
  selectLesson(current, !!requestedLesson, dayPractice && "case:" + dayPractice[0] === current.url ? dayPractice[1] : undefined);
  showNav(true);
  initShell();
  initFeedback();
  if (learner) {
    function labelStudyPrivacy() {
      for (const notice of document.querySelectorAll("[data-study-privacy]")) {
        notice.textContent = shellText(
          "Course administrators can see your progress, active practice time, exercise activity, country and referring site.",
          "La administración del curso puede ver tu avance, tiempo de práctica activa, actividad por ejercicio, país y sitio de procedencia.",
        );
        notice.hidden = false;
      }
    }
    labelStudyPrivacy();
    $("lang").addEventListener("change", labelStudyPrivacy);
    try {
      const { startActivityTracker } = await import("./activity.js");
      tracker = startActivityTracker((packet) =>
        cloudRequest("/activity", packet, learner, 10000),
      );
      tracker.set(
        shellPage === "lesson" ? practiceId(current) : "",
        shellPage === "lesson" ? step : 0,
      );
      document.addEventListener(
        "toggle",
        (event) => {
          if (
            event.target.open &&
            event.target.matches?.("#workspace details.help:first-of-type")
          )
            tracker.action("hint");
        },
        true,
      );
      document.addEventListener("click", (event) => {
        if (event.target.closest?.('.study-guide a[href*="youtube.com/"]'))
          tracker.action("video");
      });
    } catch {}
  }
})();
