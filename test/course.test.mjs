import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = async (path) =>
  JSON.parse(await readFile(new URL("../content/" + path, import.meta.url)));
const manifest = await read("catalog.json");
const tracks = await Promise.all(
  manifest.map((name) => read("courses/" + name)),
);
const lessons = tracks.flat();

test("lesson identifiers are unique so a saved exercise opens the same lesson", () => {
  assert.equal(
    new Set(lessons.map((lesson) => lesson.url)).size,
    lessons.length,
  );
});

test("both languages have the same exercises and answer keys", () => {
  for (const lesson of lessons) {
    const es = lesson.es;
    assert.ok(lesson.title && es?.title, lesson.url);
    if (lesson.tasks) {
      assert.ok(lesson.tasks.length, lesson.url);
      assert.equal(lesson.tasks.length, es.tasks.length, lesson.url);
      lesson.tasks.forEach((task, i) => {
        assert.ok(task.name && es.tasks[i].name, lesson.url);
        if (lesson.mode === "decisions") {
          assert.equal(task.kind, es.tasks[i].kind);
          assert.deepEqual(task.order ?? task.answer, es.tasks[i].order ?? es.tasks[i].answer);
          assert.equal(task.options.length, es.tasks[i].options.length);
        } else if (lesson.mode === "project") {
          assert.equal(task.kind, "project");
          assert.equal(es.tasks[i].kind, "project");
        } else {
          assert.equal(typeof task.expected, "string", lesson.url);
          assert.equal(typeof task.solution, "string", lesson.url);
          assert.equal(task.expected, es.tasks[i].expected, lesson.url);
          assert.equal(task.solution, es.tasks[i].solution, lesson.url);
        }
      });
    } else {
      for (const name of ["quiz", "extraQuiz"]) {
        assert.ok(lesson[name].question && es[name].question, lesson.url);
        assert.equal(
          lesson[name].options.length,
          es[name].options.length,
          lesson.url,
        );
        assert.equal(lesson[name].answer, es[name].answer, lesson.url);
      }
    }
  }
});

test("every Python lesson links to its handbook page and a bounded video segment", () => {
  const python = tracks[manifest.indexOf("python.json")];
  assert.ok(python.length > 0);
  for (const lesson of python) {
    assert.equal(new URL(lesson.url).origin, "https://python.datalumina.com");
    assert.equal(lesson.video?.length, 2, lesson.url);
    const [start, end] = lesson.video;
    assert.ok(
      Number.isSafeInteger(start) &&
        Number.isSafeInteger(end) &&
        start >= 0 &&
        end > start,
      lesson.url,
    );
  }
});
