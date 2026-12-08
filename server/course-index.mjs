import { exerciseId } from "../src/learning-path.js";
import publicGuideDays from "../content/guide-days.json" with { type: "json" };
import python from "../content/courses/python.json" with { type: "json" };
import applied from "../content/courses/applied-ai.json" with { type: "json" };
import business from "../content/courses/business.json" with { type: "json" };
import agents from "../content/courses/agents.json" with { type: "json" };
import challenges from "../content/courses/challenges.json" with { type: "json" };

export function indexCourse(lessons, guideDays = publicGuideDays) {
  const units = new Map(
    lessons.map((l) => [
      l.url,
      {
        en: l.title,
        exercises: l.tasks || [l.quiz, l.extraQuiz],
        translated: l.es.tasks || [l.es.quiz, l.es.extraQuiz],
        es: l.es.title,
        count: l.tasks?.length ?? 2,
        mode: l.mode,
        sources: l.study?.sources,
        progressId: exerciseId(l),
      },
    ]),
  );
  const total = Array.from(units.values()).reduce(
    (sum, unit) => sum + unit.count,
    0,
  );
  // Earlier versions stored programming attempts under the lesson URL.
  const progressUnits = new Map();
  for (const lesson of lessons) {
    const unit = units.get(lesson.url);
    if (unit.progressId !== lesson.url) {
      progressUnits.set(lesson.url, { ...unit, count: lesson.legacyCount ?? 1, historical: true });
    }
    progressUnits.set(unit.progressId, unit);
  }
  return { units, progressUnits, total, guideDays };
}

export const publicCourse = indexCourse([
  ...python,
  ...applied,
  ...business,
  ...agents,
  ...challenges,
]);
