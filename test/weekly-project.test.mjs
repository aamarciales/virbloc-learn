import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { publicCourse } from "../server/course-index.mjs";
import { acceptsProgress } from "../server/progress-fields.mjs";
import { lessonQuestion } from "../server/tutor-scope.mjs";
import {
  projectLesson,
  projectProgress,
  trialNames,
  trialKey,
  weekNumber,
  projectGuideDays,
} from "../src/learning-path.js";
import { assessTrial, exampleProject, instruction, restoreProject } from "../src/project-week.js";

const english = (en) => en;
const spanish = (_, es) => es;
const projectItem = projectProgress + "#0";

test("the guide offers two starting points and a return to the same project in every week", async () => {
  const guide = await readFile(new URL("../src/guia.html", import.meta.url), "utf8");
  assert.match(guide, /href="[^"]*[?]lesson=/);
  for (const week of [1, 2, 3, 4]) {
    assert.match(guide, new RegExp('href="/[?]case=automation-studio&amp;week=' + week + '"'));
    assert.equal(weekNumber(String(week)), week);
  }
  for (const value of [0, 5, "1e0", "01", null]) assert.equal(weekNumber(value), undefined);
});

test("only option activities accept saved first responses and their tutor waits too", () => {
  for (const [id, unit] of publicCourse.units) {
    unit.exercises.forEach((task, i) => {
      const key = "predictions:" + unit.progressId + "#" + i;
      const hasOptions = Array.isArray(task.options);
      assert.equal(
        acceptsProgress(publicCourse, key, { text: "I would check the input.", revealed: true }),
        hasOptions,
      );
      assert.equal(acceptsProgress(publicCourse, key, { text: " ", revealed: true }), false);
      assert.equal(acceptsProgress(publicCourse, key, { text: "", revealed: false }), hasOptions);
      if (hasOptions) {
        const input = {
          lessonId: id,
          stepIndex: i,
          question: "Which detail should I look for?",
          response_pending: true,
        };
        const scope = lessonQuestion(input, publicCourse);
        assert.equal(scope.response_pending, true);
        assert.equal(scope.options, undefined);
        assert.equal(scope.options_es, undefined);
        assert.equal(scope.expected, undefined);
        assert.deepEqual(
          lessonQuestion({ ...input, response_pending: false }, publicCourse).options,
          task.options,
        );
      }
    });
  }
});

test("a usual input, the exact threshold and a missing required field yield three distinct outcomes", () => {
  const { design, trials } = exampleProject("stock", english);
  trials.normal.expected = "Notebooks\nFolders";
  trials.boundary.expect = "empty";
  trials.boundary.rationale = "Stock equal to the minimum is sufficient.";
  trials.missing.expect = "review";
  assert.ok(trialNames.every((id) => assessTrial(design, trials, id).pass));
  assert.deepEqual(assessTrial(design, trials, "missing").result.gaps, [{ row: 1, column: "Stock" }]);
  trials.missing.expect = "empty";
  assert.equal(assessTrial(design, trials, "missing").pass, false);
  trials.boundary.rows[0][1] = "7";
  assert.equal(assessTrial(design, trials, "boundary").issue, "boundary");
  trials.boundary.rows = structuredClone(trials.normal.rows);
  assert.equal(assessTrial(design, trials, "boundary").issue, "distinct");
  trials.normal.rows[0][1] = "";
  trials.normal.expect = "review";
  assert.equal(assessTrial(design, trials, "normal").issue, "normal");
});

test("weekly refinements change the instruction, preserve independent tables and retire an outdated rule", () => {
  const { design, trials } = exampleProject("time", spanish);
  design.week = 3;
  design.sourceNote = "Una lista de tareas";
  trials.normal.expected = "25";
  trials.boundary.expected = "0";
  trials.boundary.rationale = "Una tarea que todavía no tiene minutos asignados.";
  trials.missing.expect = "review";
  assert.ok(trialNames.every((id) => assessTrial(design, trials, id).pass));
  trials.boundary.checked = { id: design.rule.id, pass: true };
  const records = Object.fromEntries(trialNames.map((id) => [id, JSON.stringify(trials[id])]));
  assert.deepEqual(restoreProject(JSON.stringify(design), records, undefined, spanish), { design, trials });
  design.refinement = "Incluye únicamente las tareas pendientes del turno de la tarde.";
  assert.equal(instruction(design), design.goal + "\n" + design.refinement);
  const changed = restoreProject(JSON.stringify(design), records, undefined, spanish);
  assert.equal(changed.design.rule, null);
  assert.deepEqual(changed.trials, trials);
  assert.ok(trialNames.every((id) => acceptsProgress(publicCourse, "trials:" + trialKey(id), records[id])));
  assert.equal(acceptsProgress(publicCourse, "trials:" + trialKey("other"), records.normal), false);
});

test("a one-table project keeps its original rule and prediction when first opened in the new route", () => {
  const { design, trials } = exampleProject("stock", english);
  const prior = {
    goal: design.goal,
    columns: design.columns,
    rule: { ...design.rule, source: "ai" },
    rows: trials.normal.rows,
    expected: "Notebooks\nFolders",
  };
  delete prior.rule.id;
  const restored = restoreProject(undefined, {}, JSON.stringify(prior), english);
  assert.equal(restored.design.rule.source, "ai");
  assert.deepEqual(restored.trials.normal.rows, prior.rows);
  assert.equal(restored.trials.normal.expected, prior.expected);
  assert.ok(assessTrial(restored.design, restored.trials, "normal").pass);
  assert.equal(assessTrial(restored.design, restored.trials, "boundary").pass, false);
  assert.ok(acceptsProgress(publicCourse, "done:" + projectLesson + "#0", true));
  assert.equal(acceptsProgress(publicCourse, "done:" + projectLesson + "#0", false), false);
  assert.ok(acceptsProgress(publicCourse, "done:" + projectItem, false));
});

test("the tutor uses the reading assigned to the current project week", () => {
  projectGuideDays.forEach((day, i) => {
    const [slug, index] = publicCourse.guideDays[day];
    const unit = publicCourse.units.get("case:" + slug);
    const source = unit.sources[unit.exercises[index].source];
    const scope = lessonQuestion(
      { lessonId: projectLesson, stepIndex: 0, project_week: i + 1, question: "¿Qué idea voy a probar?" },
      publicCourse,
    );
    assert.equal(scope.project_week, i + 1);
    assert.equal(scope.reading_es, source.focusEs);
    assert.equal(scope.reading_url, source.url);
  });
});
