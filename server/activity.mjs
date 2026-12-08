import { DurableObject } from "cloudflare:workers";

const day = 86400000;
const pageSize = 12;
const actions = new Set([
  "visit",
  "lesson",
  "notes",
  "hint",
  "video",
  "run",
  "miss",
  "pass",
  "tutor",
]);
const userId = /^user_[a-zA-Z0-9]+$/;
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

export class CourseActivity extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS learners (
      id TEXT PRIMARY KEY, email TEXT, prior_signin TEXT, seen INTEGER NOT NULL DEFAULT 0,
      active_ms INTEGER NOT NULL DEFAULT 0, credited_until INTEGER NOT NULL DEFAULT 0,
      country TEXT, source TEXT, last_action TEXT, last_lesson TEXT, last_step INTEGER)`);
    this.sql.exec(
      "CREATE INDEX IF NOT EXISTS learners_seen ON learners(seen DESC, id)",
    );
    this.sql.exec(`CREATE TABLE IF NOT EXISTS visits (
      user TEXT NOT NULL, visit TEXT NOT NULL, seq INTEGER NOT NULL, seen INTEGER NOT NULL,
      PRIMARY KEY(user,visit))`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS visits_age ON visits(seen)");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS practice (
      user TEXT NOT NULL, lesson TEXT NOT NULL, step INTEGER NOT NULL,
      views INTEGER DEFAULT 0, runs INTEGER DEFAULT 0, misses INTEGER DEFAULT 0, passes INTEGER DEFAULT 0,
      hints INTEGER DEFAULT 0, tutor INTEGER DEFAULT 0, notes INTEGER DEFAULT 0, videos INTEGER DEFAULT 0,
      active_ms INTEGER DEFAULT 0, seen INTEGER NOT NULL, PRIMARY KEY(user, lesson, step))`);
  }

  // An operator can seed a Clerk directory export over an internal binding. There is no HTTP import route.
  seedAccount(id, email, priorSignIn) {
    if (
      !userId.test(id) ||
      !validEmail(email) ||
      !/^\d{4}-\d\d-\d\d$/.test(priorSignIn)
    )
      throw Error("Invalid directory entry");
    this.sql.exec(
      `INSERT INTO learners(id,email,prior_signin) VALUES(?,?,?) ON CONFLICT(id)
      DO UPDATE SET email=COALESCE(learners.email,excluded.email),prior_signin=excluded.prior_signin`,
      id,
      email,
      priorSignIn,
    );
  }

  record(id, email, country, packet) {
    const now = Date.now();
    return this.ctx.storage.transactionSync(() => {
      const old = this.sql
        .exec(
          "SELECT seq FROM visits WHERE user=? AND visit=?",
          id,
          packet.visit,
        )
        .toArray()[0];
      if (old && packet.seq <= old.seq) return { ok: true };
      if ((!old && packet.seq !== 1) || (old && packet.seq !== old.seq + 1))
        return { restart: true };
      if (!old) {
        this.sql.exec("DELETE FROM visits WHERE seen<?", now - 2 * day);
        this.sql.exec(
          `INSERT INTO learners(id,email,source) VALUES(?,?,?) ON CONFLICT(id)
          DO UPDATE SET source=excluded.source`,
          id,
          email,
          packet.source,
        );
      }
      this.sql.exec(
        `INSERT INTO visits(user,visit,seq,seen) VALUES(?,?,?,?)
        ON CONFLICT(user,visit) DO UPDATE SET seq=excluded.seq,seen=excluded.seen`,
        id,
        packet.visit,
        packet.seq,
        now,
      );
      const { credited_until } = this.sql
        .exec("SELECT credited_until FROM learners WHERE id=?", id)
        .one();
      // Credit overlapping windows only once, even across tabs or devices.
      const requested = packet.items.reduce((ms, item) => ms + item.ms, 0);
      let available = Math.max(0, Math.min(requested, now - credited_until));
      const credit = available;
      let lastAction = null,
        lastLesson = null,
        lastStep = null;
      for (const item of packet.items) {
        const ms = Math.min(item.ms, available);
        available -= ms;
        if (item.action) {
          lastAction = item.action;
          lastLesson = item.lesson || null;
          lastStep = item.lesson ? item.step : null;
        }
        if (!item.lesson) continue;
        const counters = [
          "lesson",
          "run",
          "miss",
          "pass",
          "hint",
          "tutor",
          "notes",
          "video",
        ].map((action) => Number(item.action === action));
        this.sql.exec(
          `INSERT INTO practice(user,lesson,step,views,runs,misses,passes,hints,tutor,notes,videos,active_ms,seen)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user,lesson,step) DO UPDATE SET views=views+excluded.views,
          runs=runs+excluded.runs,misses=misses+excluded.misses,passes=passes+excluded.passes,hints=hints+excluded.hints,
          tutor=tutor+excluded.tutor,notes=notes+excluded.notes,videos=videos+excluded.videos,active_ms=active_ms+excluded.active_ms,seen=excluded.seen`,
          id,
          item.lesson,
          item.step,
          ...counters,
          ms,
          now,
        );
      }
      this.sql.exec(
        `UPDATE learners SET email=COALESCE(?,email),seen=?,country=COALESCE(?,country),
        active_ms=active_ms+?,credited_until=CASE WHEN ?>0 THEN ? ELSE credited_until END,
        last_action=COALESCE(?,last_action),last_lesson=CASE WHEN ? IS NULL THEN last_lesson ELSE ? END,
        last_step=CASE WHEN ? IS NULL THEN last_step ELSE ? END WHERE id=?`,
        email,
        now,
        country,
        credit,
        credit,
        now,
        lastAction,
        lastAction,
        lastLesson,
        lastAction,
        lastStep,
        id,
      );
      return { ok: true };
    });
  }

  roster(offset, search) {
    const where =
      " WHERE instr(lower(COALESCE(email,'') || ' ' || id), lower(?))>0";
    const rows = this.sql
      .exec(
        "SELECT id,email,prior_signin,seen,active_ms,country,source,last_action,last_lesson,last_step FROM learners" +
          where +
          " ORDER BY seen DESC,id LIMIT ? OFFSET ?",
        search,
        pageSize,
        offset,
      )
      .toArray();
    const count = this.sql
      .exec("SELECT COUNT(*) AS n FROM learners" + where, search)
      .one().n;
    return { rows, count, hasMore: offset + rows.length < count };
  }

  practice(id) {
    return this.sql
      .exec(
        "SELECT lesson,step,views,runs,misses,passes,hints,tutor,notes,videos,active_ms,seen FROM practice WHERE user=? ORDER BY seen DESC,lesson,step",
        id,
      )
      .toArray();
  }
}

function validEmail(value) {
  return (
    typeof value === "string" &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
  );
}

function packetFrom(data, course) {
  if (
    !data ||
    !uuid.test(data.visit) ||
    !Number.isSafeInteger(data.seq) ||
    data.seq < 1 ||
    !Array.isArray(data.items) ||
    !data.items.length ||
    data.items.length > 32
  )
    return null;
  const source =
    typeof data.source === "string" &&
    data.source.length <= 253 &&
    /^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,63}$/i.test(data.source)
      ? data.source.toLowerCase()
      : null;
  let elapsed = 0;
  const items = [];
  for (const { lesson, step, action, ms } of data.items) {
    if (
      typeof lesson !== "string" ||
      !Number.isInteger(step) ||
      step < 0 ||
      !Number.isInteger(ms) ||
      ms < 0 ||
      (action !== "" && !actions.has(action)) ||
      (!action && !ms) ||
      (lesson
        ? !(step < ((course.progressUnits ?? course.units).get(lesson)?.count ?? 0))
        : step !== 0 || !["visit", "tutor"].includes(action))
    )
      return null;
    elapsed += ms;
    items.push({ lesson, step, action, ms });
  }
  return elapsed <= 45000
    ? { visit: data.visit, seq: data.seq, source, items }
    : null;
}

function position(course, lesson, step) {
  const unit = (course.progressUnits ?? course.units).get(lesson);
  return unit && step >= 0 && step < unit.count
    ? { title: unit.historical ? [unit.en + " (previous edition)", unit.es + " (edición anterior)"] : [unit.en, unit.es], step: step + 1 }
    : null;
}

async function describe(id, env, course, activity, detailed) {
  const [done, rows] = await Promise.all([
    env.PROGRESS_STORE.getByName("clerk:" + id).completedExercises(),
    activity.practice(id),
  ]);
  const completed = new Set(done);
  let exercises = 0,
    lessons = 0;
  for (const [id, unit] of course.units) {
    let count = 0;
    for (let step = 0; step < unit.count; step++)
      if (completed.has((unit.progressId ?? id) + "#" + step)) count++;
    exercises += count;
    if (count === unit.count) lessons++;
  }
  const progress = {
    exercises,
    lessons,
    total: course.total,
    lessonTotal: course.units.size,
  };
  const stalled = rows.filter(
    (row) =>
      row.misses >= 3 &&
      !course.progressUnits?.get(row.lesson)?.historical &&
      row.passes === 0 &&
      !completed.has(row.lesson + "#" + row.step),
  );
  const describeRow = (row) => ({
    ...row,
    lesson: position(course, row.lesson, row.step),
  });
  return detailed
    ? {
        progress,
        stalled: stalled.map(describeRow),
        practice: rows.map(describeRow),
      }
    : { progress, stalledCount: stalled.length };
}

export const activityPaths = new Set([
  "/api/activity",
  "/api/admin/learners",
  "/api/admin/learner",
]);

export async function handleActivity(
  path,
  request,
  env,
  claims,
  adminId,
  courseFor,
  readPayload,
  reply,
) {
  const id = claims.sub;
  if (path !== "/api/activity" && id !== adminId)
    return reply(403, { error: "Acceso reservado a la administración." });
  let data;
  try {
    data = await readPayload(request, 16000);
  } catch {
    return reply(400, { error: "Solicitud inválida." });
  }
  if (!data || typeof data !== "object" || Array.isArray(data))
    return reply(400, { error: "Solicitud inválida." });
  const activity = env.COURSE_ACTIVITY.getByName("course");
  if (path === "/api/activity") {
    let packet;
    try {
      packet = packetFrom(data, courseFor(id));
    } catch {
      packet = null;
    }
    if (!packet) return reply(400, { error: "Actividad inválida." });
    const email =
      (claims.email_verified === true || claims.email_verified === "true") &&
      validEmail(claims.email)
        ? claims.email
        : null;
    const geo = request.cf?.country;
    const country =
      typeof geo === "string" && /^[A-Z]{2}$/.test(geo) && geo !== "XX"
        ? geo
        : null;
    return reply(200, await activity.record(id, email, country, packet));
  }
  if (path === "/api/admin/learner") {
    if (typeof data.id !== "string" || !userId.test(data.id))
      return reply(400, { error: "Cuenta inválida." });
    return reply(
      200,
      await describe(data.id, env, courseFor(data.id), activity, true),
    );
  }
  const { offset = 0, search = "" } = data;
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    typeof search !== "string" ||
    search.length > 254
  )
    return reply(400, { error: "Página inválida." });
  const page = await activity.roster(offset, search.trim());
  const rows = await Promise.all(
    page.rows.map(async (row) => {
      const course = courseFor(row.id);
      return {
        ...row,
        last_lesson: position(course, row.last_lesson, row.last_step),
        ...(await describe(row.id, env, course, activity, false)),
      };
    }),
  );
  return reply(200, { ...page, rows });
}
