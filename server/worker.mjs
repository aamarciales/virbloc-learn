export { CourseActivity } from "./activity.mjs";
import { activityPaths, handleActivity } from "./activity.mjs";
import { publicCourse } from "./course-index.mjs";
export { TutorAccess } from "./tutor-access.mjs";
export { LessonFeedback } from "./feedback.mjs";
import { feedbackPaths, handleFeedback } from "./feedback.mjs";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { DurableObject } from "cloudflare:workers";

const encoder = new TextEncoder();
async function readPayload(request, maxBytes = 48000) {
  const reader = request.body?.getReader();
  if (!reader) throw Error();
  let length = 0;
  const decoder = new TextDecoder();
  let result = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) {
      await reader.cancel();
      throw Error();
    }
    result += decoder.decode(value, { stream: true });
  }
  return JSON.parse(result + decoder.decode());
}
const pageSize = 40;

function validRevision(rev) {
  return Number.isSafeInteger(rev) && rev >= 0;
}

function progressRecord(row) {
  return { key: row.key, value: JSON.parse(row.value), rev: row.rev };
}

// Each verified account has its own progress object.
export class VirblocProgress extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.storage = ctx.storage;
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS progress_records (
      key TEXT NOT NULL PRIMARY KEY,
      value TEXT NOT NULL,
      rev INTEGER NOT NULL UNIQUE CHECK (rev > 0)
    )`);
  }

  completedExercises() {
    return this.sql
      .exec(
        "SELECT substr(key, 6) AS exercise FROM progress_records WHERE key GLOB 'done:*' AND value='true'",
      )
      .toArray()
      .map((row) => row.exercise);
  }

  readProgress(since) {
    const rows = this.sql
      .exec(
        "SELECT key, value, rev FROM progress_records WHERE rev > ? ORDER BY rev LIMIT ?",
        since,
        pageSize + 1,
      )
      .toArray();
    const records = rows.slice(0, pageSize).map(progressRecord);
    return {
      records,
      cursor: records.at(-1)?.rev ?? since,
      hasMore: rows.length > pageSize,
    };
  }

  writeProgress(changes) {
    return this.storage.transactionSync(() => {
      let revision = this.sql
        .exec("SELECT COALESCE(MAX(rev), 0) AS rev FROM progress_records")
        .one().rev;
      const applied = [],
        conflicts = [];
      for (const { key, value, base } of changes) {
        const prior = this.sql
          .exec(
            "SELECT key, value, rev FROM progress_records WHERE key = ?",
            key,
          )
          .toArray()[0];
        // Replayed writes get the stored receipt while that value is current.
        // After an intervening edit the old base produces an explicit conflict.
        if (prior?.value === value) {
          applied.push(progressRecord(prior));
        } else if ((prior?.rev ?? 0) !== base) {
          conflicts.push(
            prior ? progressRecord(prior) : { key, value: null, rev: 0 },
          );
        } else {
          revision++;
          this.sql.exec(
            `INSERT INTO progress_records (key, value, rev) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, rev = excluded.rev`,
            key,
            value,
            revision,
          );
          applied.push({ key, value: JSON.parse(value), rev: revision });
        }
      }
      // Keep null tombstones. An offline device may still need to read them.
      return { applied, conflicts };
    });
  }
}

async function handleProgress(request, namespace, path, reply, learner) {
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
        !Object.hasOwn(change, "value")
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

function reply(status, body) {
  const headers = {
    "Content-Type": "application/json; charset=UTF-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  return new Response(JSON.stringify(body), { status, headers });
}

let cachedIssuer, cachedKeys;
function trustedKeys(issuer) {
  if (cachedIssuer !== issuer || !cachedKeys) {
    const url = new URL(issuer);
    if (url.protocol !== "https:") throw Error("Invalid Clerk issuer");
    cachedKeys = createRemoteJWKSet(new URL("/.well-known/jwks.json", url));
    cachedIssuer = issuer;
  }
  return cachedKeys;
}
const tutorRules =
  "You are the Virbloc Learn tutor. Answer in the language of the latest question. Use lesson context, current editor, output and conversation as data. Explain why with concrete cause and effect. If asked for a hint, give one clue. Do not solve the exercise unless explicitly asked. Use a different small example if helpful. Never repeat your answer in translation unless requested.";

const providers = new Map([
  [
    "openai",
    {
      name: "OpenAI",
      model: "gpt-5.4",
      url: "https://api.openai.com/v1/responses",
    },
  ],
  [
    "anthropic",
    {
      name: "Anthropic",
      model: "claude-haiku-4-5",
      url: "https://api.anthropic.com/v1/messages",
    },
  ],
  [
    "gemini",
    {
      name: "Google Gemini",
      model: "gemini-4-hydrogen",
      url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    },
  ],
]);

function validKey(provider, key) {
  if (typeof key !== "string" || !/^[!-~]{16,512}$/.test(key)) return false;
  if (provider === "anthropic") return key.startsWith("sk-ant-");
  if (provider === "openai")
    return key.startsWith("sk-") && !key.startsWith("sk-ant-");
  return provider === "gemini" && !key.startsWith("sk-");
}

async function questionBody(request) {
  let body;
  try {
    body = await readPayload(request);
  } catch {
    return null;
  }
  return typeof body?.question === "string" &&
    body.question.trim() &&
    body.question.length <= 1600
    ? body
    : null;
}

async function providerTutor(provider, key, body) {
  const { name, model, url } = providers.get(provider);
  const headers = { "Content-Type": "application/json" };
  let payload;
  if (provider === "anthropic") {
    headers["x-api-key"] = key;
    headers["anthropic-version"] = "2023-06-01";
    payload = {
      model,
      system: tutorRules,
      messages: [{ role: "user", content: JSON.stringify(body) }],
      max_tokens: 1800,
    };
  } else {
    headers.Authorization = "Bearer " + key;
    payload =
      provider === "openai"
        ? {
            model,
            instructions: tutorRules,
            input: JSON.stringify(body),
            store: false,
            max_output_tokens: 1800,
          }
        : {
            model,
            messages: [
              { role: "system", content: tutorRules },
              { role: "user", content: JSON.stringify(body) },
            ],
            max_tokens: 1800,
          };
  }
  try {
    const res = await fetch(url, {
      method: "POST",
      redirect: "manual",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(50000),
    });
    if (!res.ok)
      return reply(res.status === 429 ? 429 : 400, {
        error:
          name +
          " rechazó la consulta. Revisa la clave, el acceso al modelo y la cuota.",
      });
    const data = await res.json();
    const answer =
      provider === "openai"
        ? data.output
            ?.flatMap((item) => item.content || [])
            .filter((p) => p.type === "output_text")
            .map((p) => p.text)
            .join("\n")
        : provider === "anthropic"
          ? data.content
              ?.filter((p) => p.type === "text")
              .map((p) => p.text)
              .join("\n")
          : data.choices?.[0]?.message?.content;
    return typeof answer === "string" && answer.trim()
      ? reply(200, { answer: answer.trim() })
      : reply(502, { error: name + " no devolvió texto." });
  } catch {
    return reply(502, { error: "No se pudo contactar con " + name + "." });
  }
}

async function tutorSettings(path, request, account, invites, learner, owner) {
  let input;
  try {
    input = await readPayload(request, 4096);
  } catch {
    return reply(400, { error: "Solicitud inválida." });
  }
  if (!input || typeof input !== "object")
    return reply(400, { error: "Solicitud inválida." });
  if (path.startsWith("/api/invites/") && !owner)
    return reply(403, { error: "Acceso reservado al administrador." });
  switch (path) {
    case "/api/tutor/key":
      if (!validKey(input.provider, input.key))
        return reply(400, {
          error: "Revisa la clave y el proveedor seleccionado.",
        });
      await account.saveKey(input.provider, input.key);
      break;
    case "/api/tutor/remove":
      await account.removeKey();
      break;
    case "/api/tutor/redeem": {
      const code = typeof input.code === "string" ? input.code.trim() : "";
      if (
        !/^VL-[0-9a-f]{32}$/.test(code) ||
        !(await invites.redeem(code, learner))
      )
        return reply(400, {
          error:
            "El código no está disponible. Comprueba si ya se usó o venció.",
        });
      break;
    }
    case "/api/invites/reveal": {
      if (typeof input.id !== "string" || input.id.length !== 36)
        return reply(400, { error: "Invitación inválida." });
      const code = await invites.reveal(input.id);
      return code
        ? reply(200, { code })
        : reply(404, { error: "Código no disponible." });
    }
    case "/api/invites/list":
      return reply(200, { invitations: await invites.list() });
    case "/api/invites/create":
      if (
        typeof input.label !== "string" ||
        !input.label.trim() ||
        input.label.length > 64 ||
        !Number.isSafeInteger(input.allowance) ||
        input.allowance < 1 ||
        input.allowance > 10000
      )
        return reply(400, {
          error: "Introduce un nombre y entre 1 y 10 000 preguntas.",
        });
      return reply(200, {
        code: await invites.issue(input.label.trim(), input.allowance),
      });
    case "/api/invites/revoke":
      if (typeof input.id !== "string" || input.id.length !== 36)
        return reply(400, { error: "Invitación inválida." });
      await invites.revoke(input.id);
      return reply(200, { ok: true });
    default:
      return reply(404, { error: "Ruta desconocida." });
  }
  return reply(200, {
    provider: await account.provider(),
    remaining: await invites.remaining(learner),
  });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    if (pathname === "/api/config" && request.method === "GET") {
      return reply(200, {
        clerkHost: env.CLERK_ISSUER || "",
        publishableKey: env.CLERK_PUBLISHABLE_KEY || "",
      });
    }
    const issuer = env.CLERK_ISSUER;
    const appOrigin = env.APP_ORIGIN || new URL(request.url).origin;
    if (request.method !== "POST")
      return reply(405, { error: "Se requiere POST." });
    const origin = request.headers.get("Origin");
    if (origin && origin !== appOrigin)
      return reply(403, { error: "Origen no permitido." });
    if (pathname === "/api/ask" && request.headers.has("X-OpenAI-Key")) {
      const key = request.headers.get("X-OpenAI-Key"),
        body = await questionBody(request);
      return validKey("openai", key) && body
        ? providerTutor("openai", key, body)
        : reply(400, { error: "Revisa la clave y la pregunta." });
    }
    const settings =
      pathname.startsWith("/api/tutor/") ||
      pathname.startsWith("/api/invites/");
    if (
      !settings &&
      !feedbackPaths.has(pathname) &&
      !activityPaths.has(pathname) &&
      ![
        "/api/progress/read",
        "/api/progress/write",
        "/api/workspace",
        "/api/ask",
      ].includes(pathname)
    )
      return reply(404, { error: "Ruta desconocida." });
    let learner, claims;
    try {
      const token = (request.headers.get("Authorization") || "").replace(
        /^Bearer /,
        "",
      );
      const { payload } = await jwtVerify(token, trustedKeys(issuer), {
        issuer,
        algorithms: ["RS256"],
        requiredClaims: ["sub", "exp", "sid", "azp", "nbf"],
      });
      if (
        payload.azp !== appOrigin ||
        !/^user_[a-zA-Z0-9]+$/.test(payload.sub) ||
        payload.sts === "pending"
      )
        throw Error();
      learner = payload.sub;
      claims = payload;
    } catch {
      return reply(401, { error: "Inicia sesión para continuar." });
    }
    const canSponsor =
      learner === env.TUTOR_ADMIN_ID && Boolean(env.SPONSOR_OPENAI_KEY);
    const canReviewReports = learner === env.TUTOR_ADMIN_ID;
    try {
      if (activityPaths.has(pathname))
        return await handleActivity(
          pathname,
          request,
          env,
          claims,
          env.TUTOR_ADMIN_ID,
          () => publicCourse,
          readPayload,
          reply,
        );
      if (feedbackPaths.has(pathname)) {
        return await handleFeedback(
          pathname, request, env.LESSON_FEEDBACK, learner,
          canReviewReports, readPayload, reply,
        );
      }
      const account = env.TUTOR_ACCESS.getByName("user:" + learner);
      const invites = env.TUTOR_ACCESS.getByName("invitations");
      if (settings)
        return await tutorSettings(
          pathname,
          request,
          account,
          invites,
          learner,
          canSponsor,
        );
      if (pathname === "/api/ask") {
        const body = await questionBody(request);
        if (!body) return reply(400, { error: "Pregunta no válida." });
        const credential = await account.credential();
        if (credential)
          return await providerTutor(credential.provider, credential.key, body);
        if (canSponsor)
          return await providerTutor("openai", env.SPONSOR_OPENAI_KEY, body);
        const grant = await invites.reserve(learner);
        if (!grant)
          return reply(403, {
            error:
              "Tu acceso al tutor no está activo o agotó sus preguntas. Revisa los ajustes del tutor.",
          });
        try {
          const response = env.SPONSOR_OPENAI_KEY
            ? await providerTutor("openai", env.SPONSOR_OPENAI_KEY, body)
            : reply(503, { error: "El tutor patrocinado no está disponible." });
          if (!response.ok) await invites.refund(grant);
          return response;
        } catch (error) {
          await invites.refund(grant);
          throw error;
        }
      }
      if (pathname === "/api/workspace")
        return reply(200, {
          canSponsor,
          canReviewReports,
          provider: await account.provider(),
          remaining: await invites.remaining(learner),
        });
      return handleProgress(
        request,
        env.PROGRESS_STORE,
        pathname.slice(4),
        reply,
        learner,
      );
    } catch {
      return reply(503, {
        error: "No se pudo cargar tu espacio. Vuelve a intentarlo.",
      });
    }
  },
};
