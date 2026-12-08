import { limits, validColumns, validPlan } from "./automation.js";
import { trialNames, weekNumber } from "./learning-path.js";
import { assessTrial, exampleProject, instruction, newTrial, restoreProject } from "./project-week.js";

function describe(plan, t) {
  const op = {
    eq: t("equals", "es igual a"),
    ne: t("differs from", "es distinto de"),
    contains: t("contains", "contiene"),
    lt: "<",
    lte: "≤",
    gt: ">",
    gte: "≥",
    empty: t("is empty", "está vacío"),
    present: t("has a value", "tiene un valor"),
  };
  const filters = plan.filters.map((f) =>
    [f.field, op[f.op], f.otherField || (Object.hasOwn(f, "value") ? "«" + f.value + "»" : "")]
      .filter(Boolean)
      .join(" "),
  );
  const actions = {
    list: t("Show ", "Mostrar ") + (plan.fields || []).join(" · "),
    count: t("Count matching rows", "Contar filas coincidentes"),
    sum: t("Sum ", "Sumar ") + plan.field,
    group_count: t("Count rows by ", "Contar filas por ") + plan.groupBy,
    group_sum: t("Sum ", "Sumar ") + plan.field + t(" by ", " por ") + plan.groupBy,
    draft: t("Prepare drafts", "Preparar borradores") + " — " + (plan.template || ""),
  };
  return [
    filters.join(plan.match === "any" ? t(" or ", " o ") : t(" and ", " y ")) ||
      t("Use all rows", "Usar todas las filas"),
    actions[plan.action],
  ];
}
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(label, fn, cls) {
  const b = el("button", label, cls);
  b.type = "button";
  b.onclick = fn;
  return b;
}
function area(label, value, max, fn, id) {
  const group = el("label", label, "project-label"),
    input = el("textarea");
  input.rows = 2;
  input.maxLength = max;
  input.value = value;
  if (id) input.id = id;
  input.oninput = () => fn(input.value);
  group.append(input);
  return group;
}

export function mountProject(
  root,
  { t, raw, rawTrials, legacy, initialWeek, changeWeek, save, connected, connect, compile, activity },
) {
  const restored = restoreProject(raw, rawTrials, legacy, t);
  let { design, trials } = restored;
  if (!raw && !legacy && weekNumber(initialWeek)) {
    design.goal = "";
    design.rule = null;
    design.required = [];
    design.columns = t(["Task", "Status"], ["Tarea", "Estado"]);
    trials = Object.fromEntries(trialNames.map((id) => [id, newTrial([["", ""]])]));
  }
  design.week = weekNumber(initialWeek) || design.week;
  let active = design.week === 4 ? "missing" : "normal",
    generation = 0,
    busy = false,
    message = "";
  const frame = el("div");
  root.replaceChildren(frame);
  const names = {
    normal: t("Usual case", "Caso habitual"),
    boundary: t("Boundary case", "Caso límite"),
    missing: t("Missing data", "Dato ausente"),
  };
  const titles = t(
    ["Define your task", "Refine the rule", "Test the boundary", "Check all three cases"],
    ["Define tu tarea", "Afina la regla", "Prueba el límite", "Comprueba los tres casos"],
  );
  const assignments = t(
    [
      "Choose a task you repeat. Describe who needs the result and which source you would use.",
      "Return to the same task. Add a condition or exception and decide which missing fields should stop the automation.",
      "Predict the output for a usual input and for one right at the boundary. Run the same rule on both tables.",
      "Leave a value blank in the third table. Predict what should happen, then check all three cases against the same rule.",
    ],
    [
      "Elige una tarea que repitas. Describe quién necesita el resultado y de dónde saldrán los datos.",
      "Retoma el mismo encargo. Añade una condición o excepción y decide qué datos son imprescindibles para continuar.",
      "Predice la salida para una entrada habitual y otra justo en el límite. Prueba ambas tablas con la misma regla.",
      "Deja un dato en blanco en la tercera tabla. Predice lo que debería pasar y comprueba los tres casos con la misma regla.",
    ],
  );
  const issues = {
    normal: t(
      "Enter a usual row and fill the required columns.",
      "Incluye una fila habitual y completa las columnas imprescindibles.",
    ),
    distinct: t("Use a different table for each case.", "Usa datos distintos en cada caso."),
    describe: t("Write which boundary you are testing.", "Explica qué límite estás poniendo a prueba."),
    boundary: t(
      "Include a row exactly at a threshold used by your rule.",
      "Incluye una fila justo en uno de los umbrales que compara tu regla.",
    ),
    missing: t(
      "Leave a cell blank to test a missing value.",
      "Deja una celda vacía para probar qué pasa cuando falta un dato.",
    ),
    prediction: t(
      "Enter your expected output, or select another expected outcome.",
      "Escribe la salida prevista o elige otro resultado esperado.",
    ),
    number: t(
      "A comparison or sum needs a number. Check the data or mark that column as required in week 2.",
      "Una comparación o suma necesita un número. Revisa la entrada o marca esa columna como imprescindible en la semana 2.",
    ),
    table: t(
      "Check the column names and generate the rule again.",
      "Revisa las columnas y vuelve a generar la regla.",
    ),
  };
  function persist(completion) {
    save(
      JSON.stringify(design),
      Object.fromEntries(trialNames.map((id) => [id, JSON.stringify(trials[id])])),
      completion,
    );
  }
  function move(week) {
    design.week = week;
    active = week === 4 ? "missing" : "normal";
    message = "";
    persist();
    changeWeek(week);
    draw();
    frame.querySelector("[aria-current=step]").focus();
  }
  function clearDisplay() {
    frame.querySelector("#projectResult")?.replaceChildren();
    frame.querySelector("#suiteResult")?.replaceChildren();
  }
  function editTrial() {
    trials[active].checked = null;
    clearDisplay();
    updateSummary();
    persist(false);
  }
  function ruleChanged(recompile = true) {
    generation++;
    busy = false;
    message = "";
    if (recompile) design.rule = null;
    else if (design.rule) design.rule.id = crypto.randomUUID();
    for (const id of trialNames) trials[id].checked = null;
    clearDisplay();
    updateRule();
    updateSummary();
    persist(false);
  }
  function updateRule() {
    const box = frame.querySelector("#projectRule"),
      run = frame.querySelector("#projectRun"),
      build = frame.querySelector("#projectBuild"),
      suite = frame.querySelector("#projectSuite");
    if (!box) return;
    box.replaceChildren();
    if (design.rule) {
      box.append(
        el(
          "h4",
          design.rule.source === "ai"
            ? t("Rule created from your instruction", "Regla creada a partir de tu encargo")
            : t("Prepared example rule", "Regla del ejemplo preparado"),
        ),
      );
      const ol = el("ol");
      for (const v of describe(design.rule.plan, t)) ol.append(el("li", v));
      if (design.required.length)
        ol.prepend(
          el(
            "li",
            t("Pause for review if missing: ", "Pedir revisión si falta algún valor en ") +
              design.required.map((i) => design.columns[i]).join(", "),
          ),
        );
      box.append(ol);
    } else
      box.append(
        el(
          "p",
          t(
            "Create a rule for your instruction or load an example.",
            "Crea una regla para tu encargo o carga un ejemplo.",
          ),
        ),
      );
    if (run) run.disabled = !design.rule;
    if (suite) suite.disabled = !design.rule;
    if (build) build.disabled = busy;
    frame.querySelector("#projectStatus").textContent = message;
  }
  async function buildRule() {
    if (busy) return;
    const goal = instruction(design);
    if (!validColumns(design.columns) || design.goal.trim().length < 5 || goal.length > limits.goal) {
      message = t(
        "Give every column a unique name. Write an instruction of at least five characters and keep the task and refinement within 1,000 characters together.",
        "Dale un nombre distinto a cada columna. Escribe al menos cinco caracteres en el encargo y un máximo de 1.000 entre el encargo y la mejora.",
      );
      updateRule();
      return;
    }
    if (!connected()) {
      message = t(
        "Connect your tutor or load a prepared example.",
        "Conecta tu tutor o carga un ejemplo preparado.",
      );
      updateRule();
      connect();
      return;
    }
    ruleChanged();
    const ticket = ++generation;
    busy = true;
    message = t("The AI is preparing your rule…", "La IA está preparando tu regla…");
    updateRule();
    try {
      const reply = await compile({ goal, columns: [...design.columns], language: t("en", "es") });
      if (ticket !== generation || !frame.isConnected) return;
      if (validPlan(reply.plan, design.columns)) {
        design.rule = {
          goal,
          columns: [...design.columns],
          plan: reply.plan,
          source: "ai",
          id: crypto.randomUUID(),
        };
        message = t(
          "Rule ready. Run it on your test data.",
          "Tu regla está lista. Ejecútala con tus datos de prueba.",
        );
        persist(false);
      } else {
        const hints = {
          fields: t("Name the columns to use.", "Indica qué columnas debe usar."),
          condition: t(
            "Specify the condition and what happens at the boundary.",
            "Precisa la condición y qué ocurre en el límite.",
          ),
          external: t(
            "Try a list or a draft you can review in the table.",
            "Pide una lista o un borrador que puedas revisar en la tabla.",
          ),
          action: t(
            "Choose a list, count, sum, grouped result or draft.",
            "Elige una lista, recuento, suma, resumen por grupo o borrador.",
          ),
        };
        message =
          hints[reply.clarify] ||
          t("Describe one task and the output you expect.", "Describe una tarea y la salida que esperas.");
      }
    } catch (err) {
      if (ticket === generation) message = err.message;
    } finally {
      if (ticket === generation && frame.isConnected) {
        busy = false;
        updateRule();
      }
    }
  }
  function renderDesign() {
    const panel = el("details", undefined, "project-section");
    panel.open = design.week <= 2;
    panel.append(el("summary", t("My task and its rule", "Mi encargo y su regla")));
    const choices = el("div", undefined, "project-actions"),
      picker = el("select");
    picker.setAttribute("aria-label", t("Example to load", "Ejemplo para cargar"));
    for (const [id, name] of [
      ["stock", t("Restock items", "Reponer artículos")],
      ["time", t("Pending minutes", "Minutos pendientes")],
      ["draft", t("Request confirmations", "Confirmaciones de solicitudes")],
    ])
      picker.add(new Option(name, id));
    choices.append(
      picker,
      button(t("Load example", "Cargar ejemplo"), () => {
        if (
          (design.goal || design.sourceNote || trials.normal.rows.some((row) => row.some(Boolean))) &&
          !window.confirm(
            t(
              "Replace this project and its test cases with the example?",
              "¿Reemplazar este proyecto y sus pruebas por el ejemplo?",
            ),
          )
        )
          return;
        const week = design.week;
        ({ design, trials } = exampleProject(picker.value, t));
        design.week = week;
        generation++;
        busy = false;
        message = "";
        persist(false);
        draw();
      }),
    );
    panel.append(
      choices,
      area(
        t("What should your automation do?", "¿Qué debe hacer tu automatización?"),
        design.goal,
        limits.goal,
        (v) => {
          design.goal = v;
          ruleChanged();
        },
        "projectGoal",
      ),
    );
    if (design.week === 1)
      panel.append(
        area(
          t(
            "Who needs the result, and where will the data come from?",
            "¿Quién necesita el resultado y de dónde saldrán los datos?",
          ),
          design.sourceNote,
          500,
          (v) => {
            design.sourceNote = v;
            persist();
          },
          "projectSource",
        ),
      );
    if (design.week >= 2) {
      panel.append(
        area(
          t(
            "Which condition or exception should the AI add to the rule?",
            "¿Qué condición o excepción debe añadir la IA a la regla?",
          ),
          design.refinement,
          limits.goal,
          (v) => {
            design.refinement = v;
            ruleChanged();
          },
          "projectRefinement",
        ),
      );
      const required = el("fieldset");
      required.id = "requiredFields";
      required.append(
        el(
          "legend",
          t(
            "Pause for review if any of these columns is blank",
            "Pedir revisión si falta un valor en estas columnas",
          ),
        ),
      );
      design.columns.forEach((c, i) => {
        const label = el("label", undefined, "project-check"),
          check = el("input");
        check.type = "checkbox";
        check.checked = design.required.includes(i);
        check.onchange = () => {
          design.required = check.checked ? [...design.required, i] : design.required.filter((n) => n !== i);
          ruleChanged(false);
        };
        label.append(check, el("span", c));
        required.append(label);
      });
      panel.append(required);
    }
    const build = button(t("Create rule with AI", "Crear regla con IA"), buildRule, "primary");
    build.id = "projectBuild";
    const status = el("p", "", "project-status");
    status.id = "projectStatus";
    status.setAttribute("role", "status");
    panel.append(
      el(
        "p",
        t(
          "The tutor’s AI uses your task, refinement and column names. Test rows stay on your device during execution.",
          "La IA del tutor recibe el encargo, la mejora y los nombres de columna. La prueba se ejecuta con tus datos en el dispositivo.",
        ),
        "project-caption",
      ),
      build,
      status,
    );
    return panel;
  }
  function renderTable() {
    const trial = trials[active],
      section = el("section", undefined, "project-section");
    section.append(el("h3", t("Test data", "Datos de prueba")));
    if (design.week >= 3) {
      const menu = el("div", undefined, "project-actions");
      menu.setAttribute("role", "group");
      menu.setAttribute("aria-label", t("Choose a test case", "Elige un caso de prueba"));
      for (const id of trialNames.slice(0, design.week === 4 ? 3 : 2)) {
        const b = button(names[id], () => {
          active = id;
          draw();
          frame.querySelector('[data-trial="' + id + '"]').focus();
        });
        b.dataset.trial = id;
        b.setAttribute("aria-pressed", String(id === active));
        menu.append(b);
      }
      section.append(menu);
    }
    if (active === "boundary")
      section.append(
        area(
          t("What is the boundary for this task?", "¿Qué valor o condición marca el límite de esta tarea?"),
          trial.rationale,
          400,
          (v) => {
            trial.rationale = v;
            editTrial();
          },
          "projectBoundary",
        ),
      );
    if (active === "missing")
      section.append(
        el(
          "p",
          t(
            "Leave a value blank in the row. Choose the outcome you expect for that missing value.",
            "Deja un valor en blanco en la fila. Elige qué debería ocurrir al faltar ese dato.",
          ),
        ),
      );
    if (active !== "normal")
      section.append(
        button(t("Copy usual rows to edit", "Copiar filas habituales para editarlas"), () => {
          if (
            trial.rows.some((row) => row.some(Boolean)) &&
            !window.confirm(t("Replace the rows of this case?", "¿Reemplazar las filas de este caso?"))
          )
            return;
          trial.rows = structuredClone(trials.normal.rows);
          editTrial();
          draw();
        }),
      );
    const scroll = el("div", undefined, "project-table-scroll"),
      grid = el("table");
    grid.id = "projectTable";
    grid.setAttribute("aria-label", t("Editable test data", "Datos de prueba editables"));
    scroll.append(grid);
    function input(v, label, max, fn) {
      const e = el("input");
      e.value = v;
      e.maxLength = max;
      e.setAttribute("aria-label", label);
      e.oninput = () => fn(e.value);
      return e;
    }
    const head = grid.createTHead().insertRow();
    design.columns.forEach((name, c) => {
      const th = el("th");
      th.scope = "col";
      if (design.week <= 2) {
        th.append(
          input(name, t("Column name ", "Nombre de columna ") + (c + 1), limits.header, (v) => {
            design.columns[c] = v;
            const lab = frame.querySelectorAll("#requiredFields span")[c];
            if (lab) lab.textContent = v;
            ruleChanged();
          }),
        );
        if (design.columns.length > 1) {
          const rm = button("×", () => {
            design.columns.splice(c, 1);
            design.required = design.required.filter((i) => i !== c).map((i) => (i > c ? i - 1 : i));
            for (const data of Object.values(trials)) data.rows.forEach((r) => r.splice(c, 1));
            ruleChanged();
            draw();
          });
          rm.setAttribute("aria-label", t("Remove column ", "Quitar columna ") + (c + 1));
          th.append(rm);
        }
      } else th.textContent = name;
      head.append(th);
    });
    head.append(el("th", t("Rows", "Filas")));
    const body = grid.createTBody();
    trial.rows.forEach((row, r) => {
      const tr = body.insertRow();
      row.forEach((v, c) =>
        tr.insertCell().append(
          input(
            v,
            t("Row ", "Fila ") + (r + 1) + t(", column ", ", columna ") + (c + 1),
            limits.cell,
            (s) => {
              row[c] = s;
              editTrial();
            },
          ),
        ),
      );
      const rm = button("×", () => {
        trial.rows.splice(r, 1);
        editTrial();
        draw();
      });
      rm.setAttribute("aria-label", t("Remove row ", "Quitar fila ") + (r + 1));
      tr.insertCell().append(rm);
    });
    const actions = el("div", undefined, "project-actions");
    const add = button(t("Add row", "Añadir fila"), () => {
      trial.rows.push(design.columns.map(() => ""));
      editTrial();
      draw();
    });
    add.disabled = trial.rows.length >= limits.rows;
    actions.append(add);
    if (design.week <= 2) {
      const addCol = button(t("Add column", "Añadir columna"), () => {
        let n = design.columns.length + 1,
          name;
        do {
          name = t("Column ", "Columna ") + n++;
        } while (design.columns.includes(name));
        design.columns.push(name);
        for (const data of Object.values(trials)) data.rows.forEach((row) => row.push(""));
        ruleChanged();
        draw();
      });
      addCol.disabled = design.columns.length >= limits.columns;
      actions.append(addCol);
    }
    section.append(scroll, actions);
    return section;
  }
  function assess(id) {
    return assessTrial(design, trials, id);
  }
  function updateSummary() {
    const box = frame.querySelector("#testSummary");
    if (!box) return;
    box.replaceChildren();
    for (const id of trialNames) {
      const mark = trials[id].checked;
      const status =
        mark && mark.id === design.rule?.id
          ? mark.pass
            ? t("Passed", "Coincide")
            : t("Review", "Revisar")
          : t("Pending", "Pendiente");
      box.append(el("li", names[id] + " · " + status));
    }
  }
  function renderTests() {
    const trial = trials[active],
      section = el("section", undefined, "project-section");
    section.append(el("h3", t("Predict and run", "Predice y ejecuta")));
    const rule = el("div", undefined, "project-rule");
    rule.id = "projectRule";
    section.append(rule);
    const lab = el("label", t("Expected outcome", "Resultado que esperas"), "project-label"),
      select = el("select");
    select.id = "projectOutcome";
    for (const [v, n] of [
      ["output", t("Specific output", "Una salida concreta")],
      ["empty", t("No output rows", "Una salida sin filas")],
      ["review", t("Stop for review", "Detenerse y pedir revisión")],
    ])
      select.add(new Option(n, v));
    select.value = trial.expect;
    const expect = area(
      t("Expected output (one result per line)", "Salida que esperas (un resultado por línea)"),
      trial.expected,
      2500,
      (v) => {
        trial.expected = v;
        editTrial();
      },
      "projectExpected",
    );
    expect.hidden = trial.expect !== "output";
    select.onchange = () => {
      trial.expect = select.value;
      expect.hidden = trial.expect !== "output";
      editTrial();
    };
    lab.append(select);
    section.append(lab, expect);
    const result = el("div", undefined, "project-result");
    result.id = "projectResult";
    result.setAttribute("aria-live", "polite");
    const run = button(
      t("Run this case", "Ejecutar este caso"),
      () => {
        activity("run");
        const a = assess(active);
        result.replaceChildren();
        frame.querySelector("#suiteResult")?.replaceChildren();
        if (a.result) {
          const x = a.result;
          result.append(el("h4", t("Actual outcome", "Resultado obtenido")));
          if (x.review)
            result.append(
              el(
                "p",
                t("Stopped for review. Missing values in ", "Se detuvo para revisión. Faltan valores en ") +
                  x.gaps.map((g) => g.column + " (" + t("row ", "fila ") + g.row + ")").join(", "),
              ),
            );
          else
            result.append(
              el(
                "pre",
                x.output.length ? x.output.join("\n") : t("(no output rows)", "(sin filas de salida)"),
              ),
              el(
                "p",
                t("Rows read", "Filas leídas") +
                  " · " +
                  trial.rows.length +
                  " | " +
                  t("Matching rows", "Filas que cumplen la regla") +
                  " · " +
                  (x.matches.map((i) => i + 1).join(", ") || "—"),
              ),
            );
        }
        result.append(
          el(
            "strong",
            a.issue
              ? issues[a.issue]
              : a.pass
                ? t("Matches your prediction.", "Coincide con tu predicción.")
                : t("Different from your prediction.", "Difiere de tu predicción."),
          ),
        );
        trial.checked = { id: design.rule.id, pass: a.pass };
        updateSummary();
        persist(a.pass ? undefined : false);
        if (a.issue !== "prediction") activity(a.pass ? "pass" : "miss");
      },
      "primary",
    );
    run.id = "projectRun";
    section.append(run, result);
    return section;
  }
  function renderSuite() {
    const panel = el("section", undefined, "project-section");
    panel.append(el("h3", t("Final check", "Comprobación final")));
    const summary = el("ul");
    summary.id = "testSummary";
    const status = el("div", "", "project-result");
    status.id = "suiteResult";
    status.setAttribute("aria-live", "polite");
    const check = button(
      t("Run all three cases", "Probar los tres casos"),
      () => {
        const outcomes = trialNames.map((id) => assess(id));
        const passed = outcomes.every((a) => a.pass),
          earned = passed && design.rule.source === "ai";
        outcomes.forEach((a, i) => {
          trials[trialNames[i]].checked = { id: design.rule.id, pass: a.pass };
        });
        updateSummary();
        activity(earned ? "pass" : passed ? "run" : "miss");
        persist(earned);
        status.replaceChildren();
        status.append(
          el(
            "strong",
            earned
              ? t(
                  "Project completed. All three cases passed with your rule.",
                  "Proyecto completado. Tu regla pasó los tres casos.",
                )
              : passed
                ? t(
                    "All example cases passed. Create your own AI rule to complete the project.",
                    "El ejemplo pasó los tres casos. Crea tu regla con la IA para completar tu proyecto.",
                  )
                : t(
                    "Review the cases below and run them again.",
                    "Revisa los casos indicados y vuelve a probar.",
                  ),
          ),
        );
        outcomes.forEach((a, i) => {
          if (!a.pass)
            status.append(
              el(
                "p",
                names[trialNames[i]] +
                  " — " +
                  (issues[a.issue] || t("Different from your prediction.", "Difiere de tu predicción.")),
              ),
            );
        });
      },
      "primary",
    );
    check.id = "projectSuite";
    panel.append(summary, check, status);
    return panel;
  }
  function draw() {
    frame.replaceChildren();
    const nav = el("nav", undefined, "project-weeks");
    nav.setAttribute("aria-label", t("Project weeks", "Semanas del proyecto"));
    titles.forEach((title, i) => {
      const b = button(t("Week ", "Semana ") + (i + 1) + " · " + title, () => move(i + 1));
      b.dataset.projectWeek = String(i + 1);
      if (i + 1 === design.week) b.setAttribute("aria-current", "step");
      nav.append(b);
    });
    const intro = el("section", undefined, "project-assignment"),
      read = el(
        "a",
        t("Open this week’s readings and lessons", "Abrir las lecturas y lecciones de esta semana"),
      );
    read.href = "/guia.html#semana-" + design.week;
    intro.append(el("h3", titles[design.week - 1]), el("p", assignments[design.week - 1]), read);
    frame.append(nav, intro, renderDesign(), renderTable(), renderTests());
    if (design.week === 4) frame.append(renderSuite());
    else
      frame.append(
        button(
          t("Continue to week ", "Continuar a la semana ") + (design.week + 1) + " →",
          () => move(design.week + 1),
          "week-next",
        ),
      );
    updateRule();
    updateSummary();
  }
  draw();
}
