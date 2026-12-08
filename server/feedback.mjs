import { DurableObject } from "cloudflare:workers";

export const feedbackPaths = new Set([
  "/api/feedback",
  "/api/feedback/inbox",
  "/api/feedback/review",
]);

export class LessonFeedback extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY, author TEXT NOT NULL, nonce TEXT NOT NULL,
      lesson TEXT NOT NULL, title TEXT NOT NULL, message TEXT NOT NULL,
      created INTEGER NOT NULL, reviewed INTEGER NOT NULL DEFAULT 0,
      UNIQUE(author, nonce)
    )`);
    this.sql.exec(
      "CREATE INDEX IF NOT EXISTS reports_inbox ON reports(reviewed, id)",
    );
    this.sql.exec(
      "CREATE INDEX IF NOT EXISTS reports_recent ON reports(author, created)",
    );
  }

  submit(author, nonce, lesson, title, message) {
    return this.ctx.storage.transactionSync(() => {
      const prior = this.sql
        .exec(
          "SELECT id, lesson, title, message FROM reports WHERE author=? AND nonce=?",
          author,
          nonce,
        )
        .toArray()[0];
      if (prior) {
        return prior.lesson === lesson &&
          prior.title === title &&
          prior.message === message
          ? { id: prior.id }
          : { conflict: true };
      }
      const now = Date.now();
      const { count } = this.sql
        .exec(
          "SELECT COUNT(*) AS count FROM reports WHERE author=? AND created>?",
          author,
          now - 3600000,
        )
        .one();
      if (count >= 20) return { limited: true };
      return this.sql
        .exec(
          "INSERT INTO reports(author,nonce,lesson,title,message,created) VALUES(?,?,?,?,?,?) RETURNING id",
          author,
          nonce,
          lesson,
          title,
          message,
          now,
        )
        .one();
    });
  }

  inbox(before) {
    const rows = this.sql
      .exec(
        "SELECT id,lesson,title,message,created FROM reports WHERE reviewed=0 AND id<? ORDER BY id DESC LIMIT 26",
        before,
      )
      .toArray();
    const reports = rows.slice(0, 25);
    return {
      reports,
      next: rows.length > 25 ? reports.at(-1).id : null,
      count: this.openCount(),
    };
  }

  openCount() {
    return this.sql
      .exec("SELECT COUNT(*) AS count FROM reports WHERE reviewed=0")
      .one().count;
  }

  review(id) {
    return (
      this.sql
        .exec("UPDATE reports SET reviewed=1 WHERE id=? RETURNING id", id)
        .toArray().length > 0
    );
  }
}

function validLesson(lesson) {
  if (lesson === "") return true;
  if (
    typeof lesson !== "string" ||
    lesson.length > 240 ||
    !lesson.startsWith("?")
  )
    return false;
  const params = new URLSearchParams(lesson.slice(1));
  if (params.size !== 1) return false;
  const [[key, value]] = params;
  return (
    (key === "lesson" || key === "case") &&
    /^[a-z\d_-]+(?:\/[a-z\d_-]+)*$/i.test(value) &&
    lesson === "?" + params.toString()
  );
}

export async function handleFeedback(
  path,
  request,
  namespace,
  author,
  reviewer,
  readPayload,
  reply,
) {
  if (path !== "/api/feedback" && !reviewer)
    return reply(403, { error: "Acceso reservado al equipo del curso." });
  let input;
  try {
    input = await readPayload(request, 16000);
  } catch {
    return reply(400, { error: "Solicitud inválida." });
  }
  if (!input || typeof input !== "object" || Array.isArray(input))
    return reply(400, { error: "Solicitud inválida." });
  const inbox = namespace.getByName("course-inbox");
  if (path === "/api/feedback/inbox") {
    if (input.countOnly === true)
      return reply(200, { count: await inbox.openCount() });
    const before =
      input.before === undefined ? Number.MAX_SAFE_INTEGER : input.before;
    if (!Number.isSafeInteger(before) || before < 1)
      return reply(400, { error: "Página inválida." });
    return reply(200, await inbox.inbox(before));
  }
  if (path === "/api/feedback/review") {
    if (!Number.isSafeInteger(input.id) || input.id < 1)
      return reply(400, { error: "Aviso inválido." });
    return (await inbox.review(input.id))
      ? reply(200, { ok: true })
      : reply(404, { error: "Aviso desconocido." });
  }
  const { nonce, lesson, title, message } = input;
  if (
    typeof nonce !== "string" ||
    !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(nonce) ||
    !validLesson(lesson) ||
    typeof title !== "string" ||
    title.length > 180 ||
    Boolean(lesson) !== Boolean(title.trim()) ||
    typeof message !== "string" ||
    !message.trim() ||
    message.length > 2000
  )
    return reply(400, {
      error: "Revisa la lección y escribe un aviso de hasta 2000 caracteres.",
    });
  const receipt = await inbox.submit(
    author,
    nonce,
    lesson,
    title.trim(),
    message.trim(),
  );
  if (receipt.limited)
    return reply(429, {
      error: "Has enviado varios avisos. Vuelve a intentarlo en una hora.",
    });
  if (receipt.conflict)
    return reply(409, { error: "Este envío ya se registró con otro texto." });
  return reply(200, receipt);
}
