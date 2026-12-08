import { limits, validColumns, validRows, validPlan, runPlan, matchesExpected } from "./automation.js";

function example(type, t) {
  let columns, rows, goal, plan;
  if (type === "time") {
    columns = t(["Task", "Status", "Minutes"], ["Tarea", "Estado", "Minutos"]);
    const pending = t("Pending", "Pendiente");
    rows = [[t("Review", "Revisar"), pending, "15"], [t("File", "Archivar"), t("Done", "Hecha"), "30"], [t("Call", "Llamar"), pending, "10"]];
    goal = t("Add up the minutes for pending tasks.", "Suma los minutos de las tareas pendientes.");
    plan = { match: "all", filters: [{ field: columns[1], op: "eq", value: pending }], action: "sum", field: columns[2] };
  } else if (type === "draft") {
    columns = t(["Name", "Request", "Status"], ["Nombre", "Solicitud", "Estado"]);
    const waiting = t("Open", "Abierta");
    rows = [["Alex", t("Receipt","Recibo"), waiting], ["Sam", t("Delivery","Entrega"), t("Closed","Cerrada")]];
    goal = t("Prepare a confirmation draft for each open request. Mention the person's name and request.", "Prepara un borrador de confirmación para cada solicitud abierta. Menciona el nombre y la solicitud.");
    plan = { match: "all", filters: [{ field: columns[2], op: "eq", value: waiting }], action: "draft",
      template: t("Hello {Name}, we received your request for {Request}.", "Hola {Nombre}, recibimos tu solicitud de {Solicitud}.") };
  } else {
    columns = t(["Item", "Stock", "Minimum"], ["Artículo", "Stock", "Mínimo"]);
    rows = [[t("Notebooks", "Cuadernos"), "3", "6"], [t("Pencils", "Lápices"), "10", "10"], [t("Folders", "Carpetas"), "2", "4"]];
    goal = t("List the items whose stock is below their minimum.", "Lista los artículos cuyo stock esté por debajo de su mínimo.");
    plan = { match: "all", filters: [{ field: columns[1], op: "lt", otherField: columns[2] }], action: "list", fields: [columns[0]] };
  }
  return { goal, columns, rows, rule: { goal, columns: [...columns], plan, source: "example" }, expected: "", emptyExpected: false };
}

function restore(raw, t) {
  let s;
  try { s = JSON.parse(raw); } catch { /* First visit. */ }
  if (!s || typeof s.goal !== "string" || s.goal.length > limits.goal || !Array.isArray(s.columns) ||
    !s.columns.length || s.columns.length > limits.columns || !s.columns.every(c => typeof c === "string" && c.length <= limits.header) ||
    !validRows(s.rows, s.columns.length)) return example("stock", t);
  if (!s.rule || !["ai", "example"].includes(s.rule.source) || s.rule.goal !== s.goal ||
    JSON.stringify(s.rule.columns) !== JSON.stringify(s.columns) || !validPlan(s.rule.plan, s.columns)) s.rule = null;
  s.expected = typeof s.expected === "string" ? s.expected.slice(0, 2500) : "";
  s.emptyExpected = s.emptyExpected === true;
  return s;
}

function describe(plan, t) {
  const op = {
    eq: t("equals", "es igual a"), ne: t("differs from", "es distinto de"), contains: t("contains", "contiene"),
    lt: "<", lte: "≤", gt: ">", gte: "≥", empty: t("is empty", "está vacío"), present: t("has a value", "tiene un valor"),
  };
  const filters = plan.filters.map(f => [f.field, op[f.op], f.otherField || (Object.hasOwn(f,"value") ? "«" + f.value + "»" : "")].filter(Boolean).join(" "));
  const actions = {
    list: t("Show ", "Mostrar ") + (plan.fields || []).join(" · "),
    count: t("Count matching rows", "Contar las filas que cumplen la regla"),
    sum: t("Sum ", "Sumar ") + plan.field,
    group_count: t("Count rows by ", "Contar filas por ") + plan.groupBy,
    group_sum: t("Sum ", "Sumar ") + plan.field + t(" by ", " por ") + plan.groupBy,
    draft: t("Prepare a draft per row", "Preparar un borrador por fila") + " — " + (plan.template || ""),
  };
  return [filters.join(plan.match === "any" ? t(" or ", " o ") : t(" and ", " y ")) || t("Use all rows", "Usar todas las filas"), actions[plan.action]];
}

export function mountProject(root, { t, raw, save, connected, connect, compile, activity, complete }) {
  let state = restore(raw, t), busy = false, revision = 0;
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const button = (label, fn, cls) => {
    const node = el("button", label, cls);
    node.type = "button";
    node.addEventListener("click", fn);
    return node;
  };
  const area = (label, value, max, onInput) => {
    const group = el("label", label, "project-label"), input = el("textarea");
    input.maxLength = max; input.rows = 2; input.value = value;
    input.addEventListener("input", () => onInput(input.value));
    group.append(input);
    return [group, input];
  };
  const block = heading => {
    const section = el("section", undefined, "project-section");
    section.append(el("h3", heading));
    root.append(section);
    return section;
  };
  const persist = () => save(JSON.stringify(state));
  const clearResult = () => { result.replaceChildren(); };
  function invalidate() {
    state.rule = null; revision++; busy = false; message.textContent = "";
    showRule(); clearResult(); persist();
  }
  root.replaceChildren();
  const design = block(t("1. Describe the job", "1. Describe el encargo"));
  const examples = el("div", undefined, "project-actions");
  const picker = el("select");
  picker.setAttribute("aria-label", t("Example to load", "Ejemplo para cargar"));
  for (const [value, name] of [["stock", t("Restock items", "Reponer artículos")], ["time", t("Time for pending tasks", "Tiempo de tareas pendientes")], ["draft", t("Request confirmations", "Confirmaciones de solicitudes")]]) {
    const opt = el("option", name); opt.value = value; picker.append(opt);
  }
  const load = button(t("Load example", "Cargar ejemplo"), () => {
    const next = example(picker.value, t);
    if ((state.rule?.source !== "example" || state.expected || JSON.stringify(state.rows) !== initialRows) &&
      !window.confirm(t("Replace this project with the selected example?", "¿Reemplazar este proyecto con el ejemplo seleccionado?"))) return;
    state = next; initialRows = JSON.stringify(next.rows); revision++; busy = false;
    goal.value = state.goal; expectation.value = ""; empty.checked = false; expectation.disabled = false;
    message.textContent = ""; drawTable(); showRule(); clearResult(); persist();
  });
  let initialRows = JSON.stringify(example(picker.value, t).rows);
  examples.append(picker, load);
  const [goalLabel, goal] = area(t("What should it do with the table?", "¿Qué debe hacer con la tabla?"), state.goal, limits.goal, v => {
    state.goal = v; invalidate();
  });
  goal.id = "projectGoal";
  const build = button(t("Create rule with AI", "Crear regla con IA"), async () => {
    if (!validColumns(state.columns) || state.goal.trim().length < 5) {
      message.textContent = t("Write an instruction and give each column a unique name.", "Escribe el encargo y dale un nombre distinto a cada columna."); return;
    }
    if (!connected()) {
      message.textContent = t("Connect your course AI or use a ready-made example.", "Conecta la IA de tu cuenta o prueba uno de los ejemplos preparados."); connect(); return;
    }
    if (busy) return;
    const ticket = ++revision;
    busy = true; state.rule = null; showRule(); clearResult(); persist();
    message.textContent = t("The AI is preparing your rule…", "La IA está preparando tu regla…");
    try {
      const response = await compile({ goal: state.goal.trim(), columns: [...state.columns], language: t("en", "es") });
      if (ticket !== revision || !design.isConnected) return;
      if (!validPlan(response.plan, state.columns)) {
        const clarifications = {
          fields: t("Name the columns the rule should use.", "Indica qué columnas debe usar la regla."),
          condition: t("Specify the condition and what should happen at its boundary.", "Indica la condición y qué debe pasar justo en el límite."),
          action: t("Choose a result: a list, count, sum, grouped summary or draft.", "Elige una salida entre lista, recuento, suma, resumen por grupo o borrador."),
          external: t("This workshop runs on the table. Try asking for a draft or a list you can review here.", "El taller trabaja con la tabla. Pide un borrador o una lista que puedas revisar aquí."),
          goal: t("Describe one task with a condition and an observable result.", "Describe una tarea con su condición y un resultado que puedas comprobar."),
        };
        message.textContent = clarifications[response.clarify] || clarifications.goal;
      } else {
        state.rule = { goal: state.goal, columns: [...state.columns], source: "ai", plan: response.plan };
        message.textContent = t("Rule ready. Review it, then run a test.", "Tu regla está lista. Revísala y ejecuta una prueba."); persist();
      }
    } catch (err) {
      if (ticket === revision && design.isConnected) message.textContent = err.message || t("Please try again.", "Vuelve a intentarlo.");
    } finally {
      if (ticket === revision && design.isConnected) { busy = false; showRule(); }
    }
  }, "primary");
  build.id = "projectBuild";
  const message = el("p", "", "project-status"); message.setAttribute("role", "status");
  design.append(examples, goalLabel, el("p", t("Your tutor’s AI uses your instruction and column names to create the rule. The test runs on your device.", "La IA de tu tutor crea la regla con tu encargo y los nombres de las columnas. La prueba se ejecuta en tu dispositivo."), "project-caption"), build, message);

  const data = block(t("2. Prepare your test data", "2. Prepara los datos de prueba"));
  const scroller = el("div", undefined, "project-table-scroll");
  const grid = el("table"); grid.id = "projectTable";
  grid.setAttribute("aria-label", t("Editable test data", "Datos de prueba editables")); scroller.append(grid);
  const addRow = button(t("Add row", "Añadir fila"), () => { state.rows.push(state.columns.map(() => "")); drawTable(); clearResult(); persist(); });
  const addColumn = button(t("Add column", "Añadir columna"), () => {
    let n = state.columns.length + 1, name;
    do { name = t("Column ", "Columna ") + n++; } while (state.columns.includes(name));
    state.columns.push(name); state.rows.forEach(row => row.push("")); drawTable(); invalidate();
  });
  function drawTable() {
    grid.replaceChildren();
    const head = grid.createTHead().insertRow();
    function cellInput(value, label, max, fn) {
      const box = el("input"); box.type = "text"; box.maxLength = max; box.value = value; box.setAttribute("aria-label", label);
      box.addEventListener("input", () => fn(box.value)); return box;
    }
    state.columns.forEach((name, c) => {
      const th = el("th"); th.scope = "col";
      th.append(cellInput(name, t("Column name ", "Nombre de columna ") + (c + 1), limits.header, v => { state.columns[c] = v; invalidate(); }));
      if (state.columns.length > 1) {
        const remove = button("×", () => { state.columns.splice(c, 1); state.rows.forEach(row => row.splice(c, 1)); drawTable(); invalidate(); });
        remove.setAttribute("aria-label", t("Remove column ", "Quitar columna ") + (c + 1)); th.append(remove);
      }
      head.append(th);
    });
    head.append(el("th", t("Rows", "Filas")));
    const body = grid.createTBody();
    state.rows.forEach((row, r) => {
      const tr = body.insertRow();
      row.forEach((value, c) => tr.insertCell().append(cellInput(value, t("Row ", "Fila ") + (r + 1) + t(", column ", ", columna ") + (c + 1), limits.cell, v => {
        row[c] = v; clearResult(); persist();
      })));
      const remove = button("×", () => { state.rows.splice(r, 1); drawTable(); clearResult(); persist(); });
      remove.setAttribute("aria-label", t("Remove row ", "Quitar fila ") + (r + 1)); tr.insertCell().append(remove);
    });
    addRow.disabled = state.rows.length >= limits.rows;
    addColumn.disabled = state.columns.length >= limits.columns;
  }
  const controls = el("div", undefined, "project-actions"); controls.append(addRow, addColumn);
  data.append(el("p", t("Change a value, try the threshold itself, or enter your own rows and column names.", "Cambia un valor, prueba el límite exacto o escribe tus propias filas y nombres de columna.")), scroller, controls);
  const test = block(t("3. Run and check the result", "3. Ejecuta y comprueba el resultado"));
  const rule = el("div", undefined, "project-rule"); rule.id = "projectRule";
  const [expectLabel, expectation] = area(t("Expected output (one result per line)", "Salida que esperas (un resultado por línea)"), state.expected, 2500, v => {
    state.expected = v; clearResult(); persist();
  });
  expectation.id = "projectExpected";
  const emptyLabel = el("label", undefined, "project-check"), empty = el("input");
  empty.type = "checkbox"; empty.checked = state.emptyExpected; expectation.disabled = empty.checked;
  empty.addEventListener("change", () => { state.emptyExpected = empty.checked; expectation.disabled = empty.checked; clearResult(); persist(); });
  emptyLabel.append(empty, document.createTextNode(t("I expect no output rows", "Espero una salida sin filas")));
  const run = button(t("Run my automation", "Ejecutar mi automatización"), () => {
    if (!state.rule) return;
    clearResult(); activity("run");
    try {
      const { matches, output } = runPlan(state.rule.plan, state.columns, state.rows);
      const list = matches.map(i => String(i + 1)).join(", ") || "—";
      result.append(el("h4", t("Actual output", "Salida obtenida")), el("pre", output.length ? output.join("\n") : t("(no output rows)", "(sin filas de salida)")),
        el("p", t("Rows read", "Filas leídas") + " · " + state.rows.length + "   |   " + t("Matching rows", "Filas que cumplen la regla") + " · " + list));
      if (state.emptyExpected || state.expected.trim()) {
        const same = state.emptyExpected ? output.length === 0 : matchesExpected(output, state.expected);
        result.append(el("strong", same ? t("Matches your expectation.", "Coincide con lo que esperabas.") : t("Different from your expectation. Review the rule and matching rows.", "Difiere de lo que esperabas. Revisa la regla y las filas que coincidieron.")));
        activity(same ? "pass" : "miss");
        if (same && state.rule.source === "ai") {
          complete(); result.append(el("p", t("Final project completed. You can keep testing this rule.", "Proyecto final completado. Puedes seguir probando tu regla.")));
        } else if (same) result.append(el("p", t("Example checked. Create a rule with AI from your own instruction to complete the project.", "Ejemplo comprobado. Crea una regla con la IA a partir de tu encargo para completar el proyecto.")));
      } else result.append(el("p", t("Write the output you expected and run again to check your project.", "Escribe la salida que esperabas y vuelve a ejecutar para comprobar tu proyecto.")));
    } catch (err) {
      activity("miss");
      result.append(el("p", err.message === "number" ? t("This rule needs numbers. Check the cells in its comparisons or sums.", "La regla necesita números. Revisa las celdas que compara o suma.") : t("Check the rule and table, then try again.", "Revisa la regla y la tabla y vuelve a probar.")));
    }
  }, "primary");
  run.id = "projectRun";
  function showRule() {
    rule.replaceChildren(); run.disabled = !state.rule; build.disabled = busy;
    if (!state.rule) {
      rule.append(el("p", t("Create a rule for your instruction or load an example.", "Crea una regla para tu encargo o carga un ejemplo."))); return;
    }
    rule.append(el("h4", state.rule.source === "ai" ? t("Rule created from your instruction", "Regla creada a partir de tu encargo") : t("Prepared example rule", "Regla del ejemplo preparado")));
    const ol = el("ol"); for (const line of describe(state.rule.plan, t)) ol.append(el("li", line)); rule.append(ol);
  }
  const result = el("div", undefined, "project-result"); result.id = "projectResult"; result.setAttribute("aria-live", "polite");
  test.append(rule, expectLabel, emptyLabel, run, result);
  drawTable(); showRule();
}
