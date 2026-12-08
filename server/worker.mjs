import { projectPath, handleProject } from "./project.mjs";
import { handleProgress } from "./progress.mjs";
import { readPayload, reply } from "./http.mjs";
import { validKey, questionBody, providerTutor, tutorSettings } from "./tutor.mjs";
import { lessonQuestion, sponsoredTutor } from "./tutor-scope.mjs";
export { CourseActivity } from "./activity.mjs";
import { activityPaths, handleActivity } from "./activity.mjs";
import { publicCourse } from "./course-index.mjs";
export { TutorAccess } from "./tutor-access.mjs";
export { LessonFeedback } from "./feedback.mjs";
import { feedbackPaths, handleFeedback } from "./feedback.mjs";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { DurableObject } from "cloudflare:workers";

const pageSize = 40;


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
    if (pathname === projectPath && request.headers.has("X-OpenAI-Key")) return handleProject(request);
    if (pathname === "/api/ask" && request.headers.has("X-OpenAI-Key")) {
      const key = request.headers.get("X-OpenAI-Key"),
        body = await questionBody(request);
      if (!validKey("openai", key) || !body) return reply(400, {error: "Revisa la clave y la pregunta."});
      const scope = lessonQuestion(body, publicCourse);
      return scope ? providerTutor("openai", key, scope) : reply(422, {error: "Abre una lección para consultar al tutor."});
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
        projectPath,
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
      if (pathname === projectPath) return await handleProject(request, { account, invites, learner, owner: canSponsor, gate: env.COURSE_GATE,
        generate: env.SPONSOR_OPENAI_KEY && ((body, rules) => providerTutor("openai", env.SPONSOR_OPENAI_KEY, body, rules)) });
      if (pathname === "/api/ask") {
        const input = await questionBody(request);
        if (!input) return reply(400, { error: "Pregunta no válida." });
        const scope = lessonQuestion(input, publicCourse);
        if (!scope) return reply(422, { error: "Abre una lección para consultar su ejercicio con el tutor." });
        const credential = await account.credential();
        if (credential) return await providerTutor(credential.provider, credential.key, scope);
        const answer = (lesson) => providerTutor("openai", env.SPONSOR_OPENAI_KEY, lesson);
        if (canSponsor) return await answer(scope);
        if (!env.SPONSOR_OPENAI_KEY) return reply(503, { error: "El tutor patrocinado no está disponible." });
        return await sponsoredTutor({ scope, account: env.COURSE_GATE, invites, learner, answer, reply });
      }
      if (pathname === "/api/workspace")
        return reply(200, {
          canSponsor,
          canReviewReports,
          provider: await account.provider(),
          sponsored: await invites.sponsored(learner),
        });
      return handleProgress(
        request,
        env.PROGRESS_STORE,
        pathname.slice(4),
        reply,
        learner,
        publicCourse,
      );
    } catch {
      return reply(503, {
        error: "No se pudo cargar tu espacio. Vuelve a intentarlo.",
      });
    }
  },
};
