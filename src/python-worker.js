importScripts("./vendor/pyodide/pyodide.js");
self.onmessage = async ({ data }) => {
  let output = "",
    truncated = false;
  function append(line) {
    if (output.length + line.length > 40000) truncated = true;
    if (output.length < 40000)
      output += (line + "\n").slice(0, 40000 - output.length);
  }
  try {
    const inputs = data.stdin === "" ? [] : data.stdin.split("|");
    const py = await loadPyodide({
      indexURL: new URL("./vendor/pyodide/", self.location.href).href,
      stdout: append,
      stderr: append,
      stdin: () => (inputs.length ? inputs.shift() : undefined),
    });
    self.postMessage({ ready: true });
    await py.runPythonAsync(data.code, { filename: "practice.py" });
    self.postMessage({ output, truncated });
  } catch (err) {
    let detail = String(err);
    const start = detail.indexOf('  File "practice.py"');
    if (start >= 0)
      detail = "Traceback (most recent call last):\n" + detail.slice(start);
    self.postMessage({ error: detail, output, truncated });
  }
};
