import {
  limits,
  validColumns,
  validRows,
  validPlan,
  runPlan,
  matchesExpected,
  numberOf,
} from "./automation.js";
import { trialNames, weekNumber } from "./learning-path.js";

export function instruction(design) {
  return [design.goal.trim(), design.refinement.trim()].filter(Boolean).join("\n");
}
export function newTrial(rows = []) {
  return { rows, expected: "", expect: "output", rationale: "", checked: null };
}
export function exampleProject(type, t) {
  let columns, rows, edge, missing, goal, plan, required;
  if (type === "time") {
    columns = t(["Task", "Status", "Minutes"], ["Tarea", "Estado", "Minutos"]);
    const pending = t("Pending", "Pendiente");
    rows = [
      [t("Review", "Revisar"), pending, "15"],
      [t("File", "Archivar"), t("Done", "Hecha"), "30"],
      [t("Call", "Llamar"), pending, "10"],
    ];
    edge = [[rows[0][0], pending, "0"]];
    missing = [[rows[0][0], pending, ""]];
    required = [1, 2];
    goal = t("Add up the minutes for pending tasks.", "Suma los minutos de las tareas pendientes.");
    plan = {
      match: "all",
      filters: [{ field: columns[1], op: "eq", value: pending }],
      action: "sum",
      field: columns[2],
    };
  } else if (type === "draft") {
    columns = t(["Name", "Request", "Status"], ["Nombre", "Solicitud", "Estado"]);
    const open = t("Open", "Abierta");
    rows = [
      ["Alex", t("Receipt", "Recibo"), open],
      ["Sam", t("Delivery", "Entrega"), t("Closed", "Cerrada")],
    ];
    edge = [[...rows[1]]];
    missing = [["Alex", "", open]];
    required = [0, 1, 2];
    goal = t(
      "Prepare a confirmation draft for each open request. Mention the person's name and request.",
      "Prepara un borrador de confirmación para cada solicitud abierta. Menciona el nombre y la solicitud.",
    );
    plan = {
      match: "all",
      filters: [{ field: columns[2], op: "eq", value: open }],
      action: "draft",
      template: t(
        "Hello {Name}, we received your request for {Request}.",
        "Hola {Nombre}, recibimos tu solicitud de {Solicitud}.",
      ),
    };
  } else {
    columns = t(["Item", "Stock", "Minimum"], ["Artículo", "Stock", "Mínimo"]);
    rows = [
      [t("Notebooks", "Cuadernos"), "3", "6"],
      [t("Pencils", "Lápices"), "10", "10"],
      [t("Folders", "Carpetas"), "2", "4"],
    ];
    edge = [[rows[0][0], "6", "6"]];
    missing = [[rows[0][0], "", "6"]];
    required = [1, 2];
    goal = t(
      "List the items whose stock is below their minimum.",
      "Lista los artículos cuyo stock esté por debajo de su mínimo.",
    );
    plan = {
      match: "all",
      filters: [{ field: columns[1], op: "lt", otherField: columns[2] }],
      action: "list",
      fields: [columns[0]],
    };
  }
  const design = {
    week: 1,
    goal,
    sourceNote: "",
    refinement: "",
    columns,
    required,
    rule: { goal, columns: [...columns], plan, source: "example", id: crypto.randomUUID() },
  };
  return { design, trials: { normal: newTrial(rows), boundary: newTrial(edge), missing: newTrial(missing) } };
}
function read(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
const short = (x, max) => (typeof x === "string" ? x.slice(0, max) : "");
function loadTrial(value, width) {
  if (!value || !validRows(value.rows, width)) return null;
  return {
    rows: value.rows,
    expected: short(value.expected, 2500),
    rationale: short(value.rationale, 400),
    expect: ["output", "empty", "review"].includes(value.expect)
      ? value.expect
      : value.emptyExpected
        ? "empty"
        : "output",
    checked:
      typeof value.checked?.id === "string" && typeof value.checked?.pass === "boolean"
        ? value.checked
        : null,
  };
}
export function restoreProject(raw, rawTrials, legacy, t) {
  const example = exampleProject("stock", t);
  const saved = read(raw),
    prior = read(legacy),
    data = saved || prior;
  if (
    !data ||
    !Array.isArray(data.columns) ||
    !data.columns.length ||
    data.columns.length > limits.columns ||
    !data.columns.every((c) => typeof c === "string" && c.length <= limits.header)
  )
    return example;
  const design = {
    week: weekNumber(data.week) || 1,
    goal: short(data.goal, limits.goal),
    sourceNote: short(data.sourceNote, 500),
    refinement: short(data.refinement, limits.goal),
    columns: data.columns,
    required: Array.isArray(data.required)
      ? [...new Set(data.required.filter((i) => Number.isInteger(i) && i >= 0 && i < data.columns.length))]
      : [],
    rule: null,
  };
  const rule = data.rule;
  if (
    rule &&
    ["ai", "example"].includes(rule.source) &&
    typeof rule.goal === "string" &&
    rule.goal.trim() === instruction(design) &&
    JSON.stringify(rule.columns) === JSON.stringify(design.columns) &&
    validPlan(rule.plan, design.columns)
  )
    design.rule = { ...rule, id: short(rule.id, 64) || crypto.randomUUID() };
  const trials = {};
  for (const id of trialNames) {
    trials[id] =
      loadTrial(read(rawTrials[id]), design.columns.length) ||
      (id === "normal" && !saved && loadTrial(prior, design.columns.length)) ||
      newTrial([Array(design.columns.length).fill("")]);
  }
  return { design, trials };
}
export function executeTrial(design, trial) {
  if (!design.rule || !validRows(trial.rows, design.columns.length)) throw Error("table");
  const gaps = [];
  trial.rows.forEach((row, i) =>
    design.required.forEach((c) => {
      if (!row[c].trim()) gaps.push({ row: i + 1, column: design.columns[c] });
    }),
  );
  if (gaps.length) return { review: true, gaps, output: [], matches: [] };
  return { review: false, ...runPlan(design.rule.plan, design.columns, trial.rows) };
}
export function assessTrial(design, trials, id) {
  const trial = trials[id];
  if (trial.expect === "output" && !trial.expected.trim()) {
    return { pass: false, issue: "prediction" };
  }
  let result;
  try {
    result = executeTrial(design, trial);
  } catch (error) {
    return { pass: false, issue: error.message === "number" ? "number" : "table" };
  }
  let issue;
  if (
    id === "normal" &&
    (result.review || !trial.rows.length || trial.rows.every((r) => r.every((v) => !v.trim())))
  )
    issue = "normal";
  if (id === "boundary") {
    if (!trial.rationale.trim()) issue = "describe";
    const numeric = design.rule.plan.filters.filter((f) => ["gt", "gte", "lt", "lte"].includes(f.op));
    if (
      !issue &&
      numeric.length &&
      !trial.rows.some((row) =>
        numeric.some((f) => {
          const a = numberOf(row[design.columns.indexOf(f.field)]);
          const b = numberOf(Object.hasOwn(f, "value") ? f.value : row[design.columns.indexOf(f.otherField)]);
          return a !== null && a === b;
        }),
      )
    )
      issue = "boundary";
  }
  if (id === "missing" && !trial.rows.some((row) => row.some((v) => !v.trim()))) issue = "missing";
  if (
    id !== "normal" &&
    trialNames
      .slice(0, trialNames.indexOf(id))
      .some((other) => JSON.stringify(trials[other].rows) === JSON.stringify(trial.rows))
  )
    issue = "distinct";
  const pass =
    !issue &&
    (result.review
      ? trial.expect === "review"
      : trial.expect === "empty"
        ? result.output.length === 0
        : trial.expect === "output" && matchesExpected(result.output, trial.expected));
  return { result, issue, pass };
}
