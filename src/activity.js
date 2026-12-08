// Only account activity on the course is measured. Input events indicate presence;
// their values, editor text, tutor messages and full referrer URLs are never read.
export function startActivityTracker(send) {
  const idleAfter = 60000;
  const queue = [];
  let visit = crypto.randomUUID(),
    seq = 1,
    sending = false,
    retryAt = 0;
  let context = null,
    elapsed = 0,
    batch = null;
  let previous = performance.now(),
    lastInput = previous;
  let focused = document.hasFocus() && !document.hidden;
  let source = null;
  try {
    const host = new URL(document.referrer).hostname;
    if (host !== location.hostname) source = host;
  } catch {}

  function sample() {
    const now = performance.now();
    if (focused && context?.lesson) {
      elapsed += Math.max(0, Math.min(now, lastInput + idleAfter) - previous);
    }
    previous = now;
  }

  function enqueue(action = "") {
    const ms = Math.min(45000, Math.floor(elapsed));
    elapsed = 0;
    if (context && (ms || action) && queue.length < 256)
      queue.push({ ...context, action, ms });
  }

  async function flush() {
    if (sending || Date.now() < retryAt) return;
    sample();
    enqueue();
    if (!batch && queue.length) {
      let ms = 0,
        length = 0;
      for (const item of queue) {
        if (length === 32 || ms + item.ms > 45000) break;
        length++;
        ms += item.ms;
      }
      batch = { visit, seq, source, items: queue.splice(0, length) };
    }
    if (!batch) return;
    sending = true;
    try {
      const result = await send(batch);
      if (result.restart) {
        visit = crypto.randomUUID();
        seq = 1;
        batch = { ...batch, visit, seq };
      } else {
        seq++;
        batch = null;
      }
    } catch {
      retryAt = Date.now() + 5000;
    } finally {
      sending = false;
    }
    if (!retryAt || Date.now() >= retryAt) {
      if (batch || queue.length) void flush();
    }
  }

  function set(lesson = "", step = 0) {
    if (context?.lesson === lesson && context.step === step) return;
    sample();
    enqueue();
    context = { lesson, step };
    enqueue(lesson ? "lesson" : "visit");
    void flush();
  }

  function action(name) {
    if (!context || (!context.lesson && name !== "tutor")) return;
    sample();
    enqueue(name);
    void flush();
  }

  function interact() {
    sample();
    lastInput = previous;
  }
  function focusChanged() {
    sample();
    const active = document.hasFocus() && !document.hidden;
    if (active && !focused) lastInput = previous;
    focused = active;
    if (!active) void flush();
  }
  for (const type of ["pointerdown", "keydown", "scroll", "touchstart"])
    document.addEventListener(type, interact, { capture: true, passive: true });
  document.addEventListener("visibilitychange", focusChanged);
  window.addEventListener("blur", focusChanged);
  window.addEventListener("focus", focusChanged);
  window.addEventListener("pagehide", () => {
    sample();
    focused = false;
    void flush();
  });
  window.addEventListener("pageshow", focusChanged);
  window.addEventListener("online", () => {
    retryAt = 0;
    void flush();
  });
  setInterval(flush, 15000);
  return { set, action };
}
