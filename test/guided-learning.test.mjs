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
