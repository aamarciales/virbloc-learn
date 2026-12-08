// The planner describes operations. Only these table operations are executable.
export const limits = Object.freeze({ columns: 6, rows: 30, header: 40, cell: 120, goal: 1000 });
const plain = x => x !== null && typeof x === "object" && !Array.isArray(x);
const has = (obj, key) => Object.hasOwn(obj, key);
const only = (obj, keys) => plain(obj) && Object.keys(obj).every(k => keys.includes(k));
const textValue = (v, max) => typeof v === "string" && v.length <= max;
const fold = v => String(v).trim().normalize("NFC").toLowerCase();
const operations = ["eq", "ne", "contains", "gt", "gte", "lt", "lte", "empty", "present"];
const actions = ["list", "count", "sum", "group_count", "group_sum", "draft"];

export function validColumns(columns) {
  return Array.isArray(columns) && columns.length > 0 && columns.length <= limits.columns &&
    columns.every(c => textValue(c, limits.header) && c.trim() === c && c && !/[{}\u0000-\u001f]/.test(c)) &&
    new Set(columns.map(fold)).size === columns.length;
}

export function validRows(rows, width) {
  return Array.isArray(rows) && rows.length <= limits.rows &&
    rows.every(row => Array.isArray(row) && row.length === width && row.every(cell => textValue(cell, limits.cell)));
}

export function validPlan(plan, columns) {
  if (!validColumns(columns) || !plain(plan) || !actions.includes(plan.action) ||
    !["all", "any"].includes(plan.match) || !Array.isArray(plan.filters) || plan.filters.length > 6) return false;
  const extra = { list: ["fields"], count: [], sum: ["field"], group_count: ["groupBy"],
    group_sum: ["field", "groupBy"], draft: ["template"] }[plan.action];
  if (!only(plan, ["action", "match", "filters", ...extra]) || !extra.every(k => has(plan, k))) return false;
  for (const f of plan.filters) {
    if (!plain(f) || !columns.includes(f.field) || !operations.includes(f.op)) return false;
    if (["empty", "present"].includes(f.op)) {
      if (!only(f, ["field", "op"])) return false;
    } else {
      if (!only(f, ["field", "op", "value", "otherField"]) || has(f, "value") === has(f, "otherField")) return false;
      if (has(f, "otherField") && !columns.includes(f.otherField)) return false;
      if (has(f, "value") && !textValue(f.value, limits.cell) && !Number.isFinite(f.value)) return false;
      if (has(f, "value") && ["gt","gte","lt","lte"].includes(f.op) && numberOf(f.value) === null) return false;
    }
  }
  if (extra.includes("fields") && !(Array.isArray(plan.fields) && plan.fields.length &&
      plan.fields.every(c => columns.includes(c)) && new Set(plan.fields).size === plan.fields.length)) return false;
  if (extra.includes("field") && !columns.includes(plan.field)) return false;
  if (extra.includes("groupBy") && !columns.includes(plan.groupBy)) return false;
  if (extra.includes("template")) {
    if (!textValue(plan.template, 320) || !plan.template.trim()) return false;
    const rest = plan.template.replace(/\{([^{}]+)\}/g, (token, c) => columns.includes(c) ? "" : token);
    if (/[{}]/.test(rest)) return false;
  }
  return true;
}
export function numberOf(v) {
  const s = String(v).trim();
  if (!/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(s)) return null;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

function testFilter(f, row, index) {
  const left = row[index.get(f.field)];
  if (f.op === "empty") return !left.trim();
  if (f.op === "present") return Boolean(left.trim());
  const right = has(f, "value") ? f.value : row[index.get(f.otherField)];
  if (f.op === "eq") return fold(left) === fold(right);
  if (f.op === "ne") return fold(left) !== fold(right);
  if (f.op === "contains") return fold(left).includes(fold(right));
  const a = numberOf(left), b = numberOf(right);
  if (a === null || b === null) throw Error("number");
  switch (f.op) {
    case "gt": return a > b;
    case "gte": return a >= b;
    case "lt": return a < b;
    case "lte": return a <= b;
  }
}
const displayNumber = n => String(Number(n.toPrecision(15)));
export function runPlan(plan, columns, rows) {
  if (!validPlan(plan, columns) || !validRows(rows, columns.length)) throw Error("table");
  const index = new Map(columns.map((c, i) => [c, i]));
  const matches = [];
  rows.forEach((row, n) => {
    if (!plan.filters.length || (plan.match === "any"
      ? plan.filters.some(f => testFilter(f, row, index))
      : plan.filters.every(f => testFilter(f, row, index)))) matches.push(n);
  });
  const kept = matches.map(n => rows[n]);
  const amount = row => {
    const n = numberOf(row[index.get(plan.field)]);
    if (n === null) throw Error("number");
    return n;
  };
  let output;
  switch (plan.action) {
    case "count": output = [String(kept.length)]; break;
    case "sum": output = [displayNumber(kept.reduce((a, row) => a + amount(row), 0))]; break;
    case "list": output = kept.map(row => plan.fields.map(c => row[index.get(c)]).join(" · ")); break;
    case "draft": output = kept.map(row => plan.template.replace(/\{([^{}]+)\}/g, (_, c) => row[index.get(c)])); break;
    default: {
      const groups = new Map();
      for (const row of kept) {
        const group = row[index.get(plan.groupBy)];
        groups.set(group, (groups.get(group) || 0) + (plan.action === "group_sum" ? amount(row) : 1));
      }
      output = Array.from(groups, ([group, total]) => group + " · " + displayNumber(total));
    }
  }
  return { matches, output };
}

export function matchesExpected(lines, expected) {
  const norm = s => s.normalize("NFC").replace(/\r/g, "").trim().split("\n").map(l => l.trim()).join("\n");
  return norm(lines.join("\n")) === norm(expected);
}
