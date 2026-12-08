import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

test("private lesson reports are idempotent, rate limited per account and reviewable only by the team", async (t) => {
  const feedback = await readFile(
    new URL("../server/feedback.mjs", import.meta.url),
    "utf8",
  );
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      compatibilityDate: "2026-12-01",
      modules: [
        {
          type: "ESModule",
          path: "feedback.mjs",
          contents:
            feedback +
            `
        export default {
          fetch(request, env) {
            const author = request.headers.get("X-Test-Account");
            return handleFeedback(new URL(request.url).pathname, request, env.LESSON_FEEDBACK,
              author, author === "editor", (req) => req.json(), (status, data) => Response.json(data, {status}));
          }
        };`,
        },
      ],
      durableObjects: {
        LESSON_FEEDBACK: { className: "LessonFeedback", useSQLite: true },
      },
    }),
  );
  t.after(() => runtime.dispose());
  const post = (path, account, data) =>
    runtime.dispatchFetch("https://course.test/api/feedback" + path, {
      method: "POST",
      headers: {
        "X-Test-Account": account,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    });
  const draft = {
    nonce: crypto.randomUUID(),
    lesson: "?lesson=getting-started%2Findex",
    title: "Prepare your workspace",
    message: "The second option has a typo.",
  };
  const first = await post("", "student", draft);
  assert.equal(first.status, 200);
  const { id } = await first.json();
  assert.deepEqual(await (await post("", "student", draft)).json(), { id });
  assert.equal(
    (await post("", "student", { ...draft, message: "Different text" })).status,
    409,
  );
  assert.equal(
    (await post("", "student", { ...draft, lesson: "https://example.com" }))
      .status,
    400,
  );
  assert.equal(
    (await post("", "student", { ...draft, message: " " })).status,
    400,
  );
  assert.equal(
    (await post("/inbox", "student", { reviewer: true })).status,
    403,
  );
  assert.equal((await post("/review", "student", { id })).status, 403);
  for (let i = 1; i < 20; i++)
    assert.equal(
      (await post("", "student", { ...draft, nonce: crypto.randomUUID() }))
        .status,
      200,
    );
  assert.equal(
    (await post("", "student", { ...draft, nonce: crypto.randomUUID() }))
      .status,
    429,
  );
  for (let i = 0; i < 6; i++)
    assert.equal(
      (await post("", "another", { ...draft, nonce: crypto.randomUUID() }))
        .status,
      200,
    );
  const page = await (await post("/inbox", "editor", {})).json();
  assert.equal(page.count, 26);
  assert.equal(page.reports.length, 25);
  const last = await (
    await post("/inbox", "editor", { before: page.next })
  ).json();
  assert.equal(last.reports[0].id, id);
  assert.equal(last.reports[0].message, draft.message);
  assert.equal(last.next, null);
  assert.ok(!Object.hasOwn(last.reports[0], "author"));
  assert.equal((await post("/review", "editor", { id })).status, 200);
  assert.deepEqual(
    await (await post("/inbox", "editor", { countOnly: true })).json(),
    { count: 25 },
  );
});
