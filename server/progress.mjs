import { readPayload } from "./http.mjs";
import { acceptsProgress } from "./progress-fields.mjs";
const encoder = new TextEncoder();
const validRevision = (value) => Number.isSafeInteger(value) && value >= 0;

export async function handleProgress(request, namespace, path, reply, learner, course) {
  if (!namespace)
    return reply(503, {
      error: "El almacenamiento del progreso aún no está disponible.",
    });
  let input;
  try {
    input = await readPayload(request, 256 * 1024);
  } catch {
    return reply(400, {
      error: "El formato o el tamaño del progreso no es válido.",
    });
  }
  try {
    const owner = namespace.getByName("clerk:" + learner);
    if (path === "/progress/read") {
      const since = input?.since ?? 0;
      if (!validRevision(since))
        return reply(400, { error: "Cursor de progreso inválido." });
      return reply(200, await owner.readProgress(since));
    }

    const changes = input?.changes;
    if (!Array.isArray(changes) || !changes.length || changes.length > 48) {
      return reply(400, { error: "Envía de 1 a 48 cambios por solicitud." });
    }
    const keys = new Set();
    const writes = [];
    for (const change of changes) {
      if (
        !change ||
        typeof change.key !== "string" ||
        !change.key ||
        change.key.length > 512 ||
        keys.has(change.key) ||
        !validRevision(change.base) ||
        !Object.hasOwn(change, "value") || !acceptsProgress(course, change.key, change.value)
      ) {
        return reply(400, {
          error: "Un cambio contiene una clave repetida o datos inválidos.",
        });
      }
      const value = JSON.stringify(change.value);
      if (encoder.encode(value).byteLength > 128 * 1024) {
        return reply(413, {
          error: "Este ejercicio supera el tamaño máximo de sincronización.",
        });
      }
      keys.add(change.key);
      writes.push({ key: change.key, value, base: change.base });
    }
    return reply(200, await owner.writeProgress(writes));
  } catch {
    return reply(503, {
      error: "No se pudo sincronizar ahora. Tus cambios pueden reintentarse.",
    });
  }
}
