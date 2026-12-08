import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

test("the admin roster uses signed identities, saved progress and deduplicated exercise activity", async (t) => {
  const activity = await readFile(
    new URL("../server/activity.mjs", import.meta.url),
    "utf8",
  );
  const tutor = await readFile(
    new URL("../server/tutor-access.mjs", import.meta.url),
    "utf8",
  );
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      compatibilityDate: "2026-12-01",
      modules: [
        {
          type: "ESModule",
          path: "test-worker.mjs",
          contents: `
        export {CourseActivity} from "./activity.mjs";
        import {handleActivity} from "./activity.mjs";
        import {TutorAccess} from "./tutor.mjs";
        import {DurableObject} from "cloudflare:workers";
        export class TestInvites extends TutorAccess {
          legacy(){this.ledger().exec("UPDATE invitations SET expires=1, allowance=30, used=30"); this.ledger().exec("DELETE FROM tutor_policy");}
          dropCopy(){this.ledger().exec("DELETE FROM invitation_codes")}
          stored(){return this.ledger().exec("SELECT hex(sealed) AS encrypted FROM invitation_codes").toArray()}
        }
        export class TestProgress extends DurableObject {completedExercises(){return ["course#0"]}}
        const course={units:new Map([["course",{en:"Memory",es:"Memoria",count:2}]]),total:2};
        export default {async fetch(req,env){
          const path=new URL(req.url).pathname;
          if(path==="/invite-test") {
            const [method,...args]=await req.json();
            return Response.json((await env.TEST_INVITES.getByName("invitations")[method](...args)) ?? null);
          }
          return handleActivity(path,req,env,{sub:req.headers.get("X-Account"),email:"learner@example.test",email_verified:req.headers.get("X-Verified")==="yes"},
          "user_Editor",()=>course,(req)=>req.json(),(status,body)=>Response.json(body,{status}));
        }}`,
        },
        { type: "ESModule", path: "activity.mjs", contents: activity },
        { type: "ESModule", path: "tutor.mjs", contents: tutor },
      ],
      bindings: { TUTOR_VAULT_V1: Buffer.alloc(32, 17).toString("base64") },
      durableObjects: {
        COURSE_ACTIVITY: { className: "CourseActivity", useSQLite: true },
        PROGRESS_STORE: { className: "TestProgress", useSQLite: true },
        TEST_INVITES: { className: "TestInvites", useSQLite: true },
      },
    }),
  );
  t.after(() => runtime.dispose());
  function post(path, account, data, verified = true) {
    return runtime.dispatchFetch("https://course.test" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Account": account,
        "X-Verified": verified ? "yes" : "no",
      },
      body: JSON.stringify(data),
    });
  }
  const student = "user_Learner",
    editor = "user_Editor";
  const packet = {
    visit: crypto.randomUUID(),
    seq: 1,
    source: "example.test",
    items: [
      { lesson: "course", step: 1, action: "lesson", ms: 0 },
      ...Array.from({ length: 3 }, () => ({
        lesson: "course",
        step: 1,
        action: "miss",
        ms: 4000,
      })),
    ],
  };
  assert.equal(
    (await post("/api/admin/learners", student, { id: editor })).status,
    403,
  );
  assert.equal(
    (await post("/api/admin/learner", student, { id: student })).status,
    403,
  );
  assert.equal(
    (
      await post("/api/activity", student, {
        ...packet,
        items: [{ ...packet.items[0], lesson: "unknown" }],
      })
    ).status,
    400,
  );
  const record = async (body) =>
    (await post("/api/activity", student, body)).json();
  assert.deepEqual(await record(packet), { ok: true });
  assert.deepEqual(await record(packet), { ok: true });
  await post(
    "/api/activity",
    "user_Other",
    {
      ...packet,
      visit: crypto.randomUUID(),
      source: "https://example.org/?private=true",
      email: "pretend@example.test",
    },
    false,
  );
  let page = await (
    await post("/api/admin/learners", editor, { search: student })
  ).json();
  assert.equal(page.rows[0].active_ms, 12000);
  assert.equal(page.rows[0].stalledCount, 1);
  assert.equal(page.rows[0].email, "learner@example.test");
  assert.deepEqual(page.rows[0].progress, {
    exercises: 1,
    lessons: 0,
    total: 2,
    lessonTotal: 1,
  });
  assert.equal(
    (
      await (
        await post("/api/admin/learners", editor, { search: "Other" })
      ).json()
    ).rows[0].email,
    null,
  );
  let detail = await (
    await post("/api/admin/learner", editor, { id: student })
  ).json();
  assert.equal(detail.stalled[0].misses, 3);
  assert.equal(detail.stalled[0].lesson.step, 2);
  assert.deepEqual(
    await record({
      ...packet,
      seq: 2,
      items: [{ lesson: "course", step: 1, action: "pass", ms: 0 }],
    }),
    { ok: true },
  );
  detail = await (
    await post("/api/admin/learner", editor, { id: student })
  ).json();
  assert.equal(detail.stalled.length, 0);

  const op = async (name, ...args) =>
    (await post("/invite-test", editor, [name, ...args])).json();
  const code = await op("issue", "Monthly study group", 30);
  const [grant] = await op("list");
  assert.ok(grant.recoverable);
  assert.ok(!JSON.stringify(grant).includes(code));
  assert.equal(await op("reveal", grant.id), code);
  const stored = await op("stored");
  assert.ok(
    !JSON.stringify(stored)
      .toLowerCase()
      .includes(Buffer.from(code).toString("hex")),
  );
  await op("legacy");
  await op("dropCopy");
  assert.equal(await op("restoreCode", "VL-" + "f".repeat(32)), false);
  assert.equal(await op("restoreCode", code), true);
  assert.equal(await op("reveal", grant.id), code);
  assert.equal(await op("redeem", code, student), true);
  assert.equal(await op("reveal", grant.id), null);
  assert.equal(await op("restoreCode", code), false);
  assert.equal(await op("sponsored", student), true);
  const ticket = await op("reserve", student);
  assert.equal(ticket.status, "ok");
  assert.equal((await op("reserve", student)).status, "busy");
  await op("finish", student, ticket, true);
  assert.equal((await op("list"))[0].used, 31);
  assert.equal(await op("redeem", code, student + "Other"), false);
  const available = [];
  for (let i = 0; i < 5; i++) available.push(await op("issue", "Seat " + i));
  const results = await Promise.all(available.map((c, i) => op("redeem", c, "user_Seat" + i)));
  assert.equal(results.filter(Boolean).length, 4);
  const waiting = results.indexOf(false);
  await op("revoke", grant.id);
  assert.equal(await op("sponsored", student), false);
  assert.equal(await op("redeem", available[waiting], "user_Seat" + waiting), true);
  const exp = await op("issue", "Revocation", 1);
  const [second] = await op("list");
  await op("revoke", second.id);
  assert.equal(await op("restoreCode", exp), false);
});
