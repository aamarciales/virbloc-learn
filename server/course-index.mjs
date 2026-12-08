import python from "../content/courses/python.json" with { type: "json" };
import applied from "../content/courses/applied-ai.json" with { type: "json" };
import business from "../content/courses/business.json" with { type: "json" };
import agents from "../content/courses/agents.json" with { type: "json" };
import challenges from "../content/courses/challenges.json" with { type: "json" };

export function indexCourse(lessons) {
  const units = new Map(
    lessons.map((l) => [
      l.url,
      {
        en: l.title,
        exercises: l.tasks || [l.quiz, l.extraQuiz],
        translated: l.es.tasks || [l.es.quiz, l.es.extraQuiz],
        es: l.es.title,
        count: l.tasks?.length ?? 2,
      },
    ]),
  );
  const total = Array.from(units.values()).reduce(
    (sum, unit) => sum + unit.count,
    0,
  );
  return { units, total };
}

export const publicCourse = indexCourse([
  ...python,
  ...applied,
  ...business,
  ...agents,
  ...challenges,
]);
