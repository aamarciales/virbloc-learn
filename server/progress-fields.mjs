import { projectLesson, projectProgress, trialKeys, validPrediction } from "../src/learning-path.js";
// Course IDs come from the signed-in account's server-selected curriculum.
export function acceptsProgress(course, key, value) {
  if (key === "language") return value === null || ["en", "es", "both"].includes(value);
  if (key === "lesson") return value === null || course.units.has(value);
  const separator = key.indexOf(":");
  const field = key.slice(0, separator), item = key.slice(separator + 1);
  const progress = course.progressUnits ?? course.units;
  if (field === "trials") return course.units.has(projectLesson) && trialKeys.has(item) && (value === null || typeof value === "string");
  if (field === "steps") {
    const lesson = progress.get(item);
    return !!lesson && (value === null || (Number.isSafeInteger(value) && value >= 0 && value < lesson.count));
  }
  const mark = item.lastIndexOf("#"), position = item.slice(mark + 1);
  if (mark < 0 || !/^(0|[1-9]\d*)$/.test(position)) return false;
  const lesson = progress.get(item.slice(0, mark));
  if (!lesson || Number(position) >= lesson.count) return false;
  if (field === "predictions") return !lesson.historical && Array.isArray(lesson.exercises[Number(position)]?.options) && (value === null || validPrediction(value));
  if (field === "done") return value === null || value === true || (lesson.progressId === projectProgress && !lesson.historical && value === false);
  if (field === "drafts" || field === "inputs") return value === null || typeof value === "string";
  if (field === "answers") return value === null || (value && Object.keys(value).length === 2 &&
    Number.isInteger(value.choice) && value.choice >= 0 && value.choice <= 20 && typeof value.checked === "boolean");
  if (field === "checks") return value === null || (value && Object.keys(value).length === 2 &&
    ["correct", "incorrect", "error"].includes(value.status) && Number.isSafeInteger(value.at) && value.at > 0);
  return false;
}
