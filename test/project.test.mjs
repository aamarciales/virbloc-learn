import assert from "node:assert/strict";
import test from "node:test";
import { validPlan, validColumns, runPlan, matchesExpected } from "../src/automation.js";
import { handleProject, planResponse } from "../server/project.mjs";
import { publicCourse } from "../server/course-index.mjs";
import { lessonQuestion } from "../server/tutor-scope.mjs";
import { acceptsProgress } from "../server/progress-fields.mjs";

const columns = ["Item", "Stock", "Minimum", "Team"];
const filter = { field: "Stock", op: "lt", otherField: "Minimum" };
const plan = { match: "all", filters: [filter], action: "list", fields: ["Item"] };
const rows = [["Paper", "3", "6", "A"], ["Pens", "8", "8", "A"], ["Tape", "0", "2", "B"]];
const input = { goal: "List items below their minimum", columns, language: "en" };
const req = (body, headers = {}) => new Request("https://example.test/api/project/plan", { method: "POST", body: JSON.stringify(body), headers });
const output = data => Response.json({answer: JSON.stringify(data)});
test("one final project follows the existing course and uses ordinary account progress", () => {
  const project = [...publicCourse.units].at(-1), [id, unit] = project;
  assert.equal(id, "case:automation-studio"); assert.equal(unit.mode, "project"); assert.equal(unit.count, 1);
  assert.ok(!("starter" in unit.exercises[0])); assert.ok(unit.sources[0].focusEn && unit.sources[0].focusEs);
  assert.equal(acceptsProgress(publicCourse, "inputs:" + id + "#0", "saved"), true);
  const scope = lessonQuestion({lessonId:id, stepIndex:0, question:"How do I test my idea?", code:"private row"}, publicCourse);
  assert.ok(!("code" in scope)); assert.equal(scope.practice_mode, "project");
});
test("changing data, including equality and zero, changes the real result", () => {
  assert.deepEqual(runPlan(plan, columns, rows), { matches: [0,2], output: ["Paper","Tape"] });
  const changed = structuredClone(rows); changed[0][1] = "6";
  assert.deepEqual(runPlan(plan, columns, changed), { matches: [2], output: ["Tape"] });
  assert.deepEqual(runPlan({...plan, filters:[{...filter, op:"lte"}]},columns,rows).matches,[0,1,2]);
  assert.deepEqual(runPlan(plan, columns, []), { matches: [], output: [] });
  assert.ok(matchesExpected(["Paper","Tape"], "Paper\r\nTape ")); assert.ok(!matchesExpected(["Tape"], "2"));
});
test("aggregation, grouping, compound filters and drafts run against the entered cells", () => {
  const base = { filters: [], match:"all" };
  assert.deepEqual(runPlan({...base,action:"group_sum",field:"Stock",groupBy:"Team"},columns,rows).output,["A · 11","B · 0"]);
  assert.deepEqual(runPlan({...base,action:"group_count",groupBy:"Team"},columns,rows).output,["A · 2","B · 1"]);
  const amounts = [["3,5"], ["0.75"], ["-1"]];
  assert.deepEqual(runPlan({...base,action:"sum",field:"Amount"},["Amount"],amounts).output,["3.25"]);
  assert.throws(()=>runPlan({...base,action:"sum",field:"Amount"},["Amount"],[[""]]),/number/);
  const any = {...base, match:"any", action:"count",filters:[filter,{field:"Item",op:"contains",value:"peN"}]};
  assert.deepEqual(runPlan(any,columns,rows).output,["3"]);
  assert.deepEqual(runPlan({...base,action:"draft",template:"Restock {Item}",filters:[filter]},columns,rows).output,["Restock Paper","Restock Tape"]);
  assert.deepEqual(runPlan({...base,action:"list",fields:["Item"],filters:[{field:"Stock",op:"empty"}]},columns,[["x","","",""]]).output,["x"]);
});
test("invalid or unsupported rules and invalid tables cannot execute", () => {
  const bad = [
    {...plan,action:"send"}, {...plan,url:"https://example.test"}, {...plan,fields:["Unknown"]},
    {...plan,filters:[{field:"Missing",op:"empty"}]}, {...plan,filters:[{...filter,value:2}]},
    {...plan,filters:[{field:"Stock",op:"lt",value:"no"}]}, {...plan,filters:[{field:"Stock",op:"empty",value:4}]},
    {...plan,action:"count",fields:["Item"]}, {...plan,match:"unsafe"},
    {action:"draft",match:"all",filters:[],template:"Draft {Unknown}"},
  ];
  bad.forEach(rule=>assert.equal(validPlan(rule,columns),false));
  assert.equal(validColumns(["Foo","foo"]),false); assert.equal(validColumns(["{name}"]),false);
  assert.throws(()=>runPlan(plan,columns,[["malformed"]]),/table/);
  const special = ["__proto__","constructor"]; const rule = {match:"all",filters:[],action:"list",fields:special};
  assert.deepEqual(runPlan(rule,special,[["ok","safe"]]).output,["ok · safe"]);
});
test("the AI proposes a plan from goal and column names only, with clarification and validation", async () => {
  let sent;
  const good = await planResponse(input, async (body,rules)=>{sent=body;assert.match(rules,/read-only/);return output(plan);});
  assert.deepEqual(await good.json(),{plan}); assert.equal(sent.goal,input.goal);assert.deepEqual(sent.columns,columns);
  assert.ok(!("rows" in sent)); assert.ok(!("expected" in sent));
  const clarify = await planResponse(input, async()=>output({clarify:"external"}));
  assert.deepEqual(await clarify.json(),{clarify:"external"});
  for (const answer of ["wrong","{}",JSON.stringify({...plan,action:"email"})])
    assert.equal((await planResponse(input,async()=>Response.json({answer}))).status,502);
  assert.equal((await handleProject(req({...input,rows}))).status,400);
  assert.equal((await handleProject(req({...input,columns:["ambiguous","ambiguous"]}))).status,400);
  assert.equal((await handleProject(req(input,{"X-OpenAI-Key":"invalid"}))).status,400);
});
test("only a scoped, active invitation uses the sponsor, preserving exact goal semantics",async()=>{
  let called=0, allow=true, active=true, finish=[];
  const access={account:{credential:async()=>null},learner:"student",owner:false,
    gate:{run:async()=>({response:{allowed:allow,question:"a brief summary"}})},
    invites:{reserve:async()=>({status:active?"ok":"inactive"}),sponsored:async()=>active,finish:async(_,__,ok)=>finish.push(ok)},
    generate:async body=>{called++;assert.equal(body.goal,input.goal);return output(plan);}};
  assert.deepEqual(await (await handleProject(req(input),access)).json(),{plan});
  allow=false;assert.equal((await handleProject(req(input),access)).status,422);
  active=false;assert.equal((await handleProject(req(input),access)).status,403);
  assert.equal(called,1);assert.deepEqual(finish,[true,false]);
});
