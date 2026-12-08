export const projectLesson = "case:automation-studio";
export const projectProgress = projectLesson + "@trials";
export const projectGuideDays = ["1-1", "2-1", "3-1", "4-5"];
export const trialNames = ["normal", "boundary", "missing"];
export function exerciseId(lesson) {
  if (lesson.mode === "decisions") return lesson.url + "@design";
  if (lesson.mode === "project") return projectProgress;
  return lesson.url;
}
export function trialKey(name) {
  return projectProgress + "#0/" + name;
}
export const trialKeys = new Set(trialNames.map(trialKey));
export function validPrediction(value) {
  return (
    !!value &&
    typeof value === "object" &&
    Object.keys(value).length === 2 &&
    typeof value.text === "string" &&
    value.text.length <= 1200 &&
    typeof value.revealed === "boolean" &&
    (!value.revealed || Boolean(value.text.trim()))
  );
}
export function weekNumber(value) {
  return /^[1-4]$/.test(String(value)) ? Number(value) : undefined;
}
