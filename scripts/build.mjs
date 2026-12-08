import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  writeFile,
} from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const at = (...parts) => path.join(root, ...parts);
const json = async (...parts) =>
  JSON.parse(await readFile(at(...parts), "utf8"));
const embed = (data) => JSON.stringify(data).replaceAll("<", "\\u003c");

const catalog = await json("content", "catalog.json");
const tracks = await Promise.all(
  catalog.map((file) => json("content", "courses", file)),
);
const guideDays = await json("content", "guide-days.json");
const dictionary = await json("content", "dictionary.json");
const template = await readFile(at("src", "index.html"), "utf8");
// String replacement callbacks preserve dollar signs in exercise code.
const html = template
  .replace("<!-- LESSONS -->", () => embed(tracks.flat()))
  .replace("<!-- GUIDE DAYS -->", () => embed(guideDays))
  .replace("<!-- DICTIONARY -->", () => embed(dictionary));

const vendor = at("dist", "vendor", "pyodide");
await mkdir(vendor, { recursive: true });
for (const file of await readdir(at("src"))) {
  if (file !== "index.html") await copyFile(at("src", file), at("dist", file));
}
await writeFile(at("dist", "index.html"), html);
for (const file of [
  "pyodide.js",
  "pyodide.asm.js",
  "pyodide.asm.wasm",
  "python_stdlib.zip",
  "pyodide-lock.json",
]) {
  await copyFile(at("node_modules", "pyodide", file), path.join(vendor, file));
}
console.log(
  `Built ${tracks.flat().length} lessons across ${tracks.length} tracks.`,
);
