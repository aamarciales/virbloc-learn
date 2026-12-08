import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { publicCourse } from "../server/course-index.mjs";
import { lessonQuestion, sponsoredTutor } from "../server/tutor-scope.mjs";
import { acceptsProgress } from "../server/progress-fields.mjs";

const json = async (name) => JSON.parse(await readFile(new URL("../content/" + name, import.meta.url)));
const lessons = (await Promise.all((await json("catalog.json")).map((n) => json("courses/" + n)))).flat();
const guideDays = await json("guide-days.json");
const workbook = await readFile(new URL("../src/guia.html", import.meta.url), "utf8");
test("every lesson offers relevant preparation and the workbook returns to practice on all 31 study blocks", () => {
  for (const lesson of lessons) {
    if (lesson.video) continue;
    assert.ok(lesson.study.sources.length, lesson.url);
    assert.ok(lesson.es.readingEn && lesson.es.readingEs, lesson.url);
    for (const source of lesson.study.sources) {
      assert.equal(new URL(source.url).protocol, "https:");
      assert.ok(source.en && source.es);
    }
    for (const side of [lesson, lesson.es])
      assert.ok(side.tasks.every((task) => task.prep || task.hint), lesson.url);
    if (lesson.study.day) assert.ok(workbook.includes('id="agentes-' + lesson.study.day + '"'));
  }
  assert.equal(new Set([...workbook.matchAll(/href="\/\?guideDay=(\d-\d)"/g)].map((m) => m[1])).size, 20);
  assert.equal(Object.keys(guideDays).length, 20);
  for (const [day, [slug, step]] of Object.entries(guideDays)) {
    assert.ok(workbook.includes('href="/?guideDay=' + day + '"'));
    assert.ok(publicCourse.units.get("case:" + slug)?.exercises[step], day);
  }
  const pythonLinks = [...workbook.matchAll(/href="\/\?lesson=([^"]+)"/g)];
  assert.equal(pythonLinks.length, 11);
  pythonLinks.forEach((m) => assert.ok(publicCourse.units.has("https://python.datalumina.com/" + m[1]), m[1]));
});

test("a sponsored answer uses the course-selected task and a scoped question", async () => {
  const id = "case:study-task-query";
  const scope = lessonQuestion({lessonId:id, stepIndex:0, question:"¿Por qué se filtra por estado?", language:"es"}, publicCourse);
  assert.ok(scope.exercise.includes("pending"));
  assert.equal(lessonQuestion({lessonId:id, stepIndex:99}, publicCourse), null);
  assert.equal(acceptsProgress(publicCourse, "done:" + id + "#0", true), true);
  assert.equal(acceptsProgress(publicCourse, "done:" + id + "#9", true), false);
  let calls = 0;
  const results = [];
  const options = {scope, learner:"student", reply:(status,body)=>({status,...body}),
    invites:{reserve:async()=>({status:"ok"}),sponsored:async()=>true,finish:async(_,__,done)=>results.push(done)},
    answer: async (body) => {calls++;assert.equal(body.question, "¿Cómo filtro los estados pendientes?");assert.ok(!Object.hasOwn(body,"history"));return {ok:true};}};
  for (const verdict of [{allowed:false,question:""}, {allowed:true,question:"¿Cómo filtro los estados pendientes?"}, null]) {
    const r = await sponsoredTutor({...options, account:{run:async()=>({response:verdict})}});
    assert.ok(r.ok || [200,503].includes(r.status));
  }
  assert.equal(calls, 1);
  assert.deepEqual(results,[false,true,false]);
});

test("each post-foundation lesson teaches a decision, a workflow and a changed scenario in both languages", () => {
  for (const l of lessons.filter(l => l.url.startsWith("case:") && l.mode !== "project")) {
    assert.equal(l.mode, "decisions", l.url);
    assert.deepEqual(l.tasks.map(t => t.kind), ["choice", "sequence", "choice"]);
    for (const side of [l, l.es]) {
      assert.notEqual(side.tasks[0].story, side.tasks[2].story);
      for (const task of side.tasks) {
        const source = l.study.sources[task.source];
        assert.ok(source.focusEn && source.focusEs && new URL(source.url).protocol === "https:", l.url);
        assert.ok(task.story && task.prep && task.prompt && task.why && task.options.every(Boolean), l.url);
        assert.equal(new Set(task.options).size, task.options.length);
        for (const field of ["starter", "solution", "expected"]) assert.ok(!(field in task), l.url);
        if (task.kind === "choice") assert.ok(task.options[task.answer], l.url);
        else {
          const positions = task.options.map((_, i) => i);
          assert.deepEqual([...task.order].sort(), positions);
          assert.notDeepEqual(task.order, positions, l.url);
        }
      }
    }
  }
});

test("old attempts are retained and new decision progress has its own bounds", () => {
  for (const l of lessons.filter(l => l.mode === "decisions")) {
    assert.ok(l.legacyCount > 0);
    const current = publicCourse.units.get(l.url).progressId;
    assert.notEqual(current, l.url);
    for (const [id, n] of [[current, l.tasks.length], [l.url, l.legacyCount]]) {
      assert.ok(acceptsProgress(publicCourse, "steps:" + id, n - 1));
      assert.ok(acceptsProgress(publicCourse, "done:" + id + "#" + (n - 1), true));
      assert.equal(acceptsProgress(publicCourse, "done:" + id + "#" + n, true), false);
    }
    assert.ok(acceptsProgress(publicCourse, "lesson", l.url));
    assert.equal(acceptsProgress(publicCourse, "lesson", current), false);
    assert.ok(publicCourse.progressUnits.get(l.url).historical);
    assert.equal(publicCourse.progressUnits.get(current), publicCourse.units.get(l.url));
  }
});

test("decision tutoring uses the assigned reading and bounded choices and protects learner notes in sponsored replies", async () => {
  const id = "case:study-task-query", unit = publicCourse.units.get(id), task = unit.exercises[1];
  const scope = lessonQuestion({lessonId:id, stepIndex:1, question:"¿Qué paso necesita el dato?",
    selectedSteps:[1,1,99,"0",-1,0], reasoning:"Mi interpretación", code:"irrelevant", reading:"untrusted"}, publicCourse);
  assert.equal(scope.practice_mode, "decisions");
  assert.deepEqual(scope.selected, [task.options[1],task.options[0]]);
  assert.equal(scope.reading_url, unit.sources[task.source].url);
  assert.equal(scope.reasoning, "Mi interpretación");
  assert.ok(!("code" in scope));
  let passed;
  await sponsoredTutor({scope, learner:"student", reply:(status,body)=>({status,...body}),
    invites:{reserve:async()=>({status:"ok"}),sponsored:async()=>true,finish:async()=>{}},
    account:{run:async()=>({response:{allowed:true,question:"¿Qué evidencia consulta la herramienta?"}})},
    answer:async body=>{passed=body;return {ok:true};}});
  assert.deepEqual(passed.selected, scope.selected);
  assert.ok(!("reasoning" in passed));
  assert.equal(passed.question, "¿Qué evidencia consulta la herramienta?");
});
