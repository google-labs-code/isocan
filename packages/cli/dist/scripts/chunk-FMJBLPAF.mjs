import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);

// scripts/lib/browser.mjs
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
var CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  process.env.CHROME_BIN,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/opt/google/chrome/chrome"
].filter(Boolean);
function chromeOrDie() {
  for (const name of ["CHROME_PATH", "CHROME_BIN"]) {
    const asked = process.env[name];
    if (asked && !existsSync(asked)) throw new Error(`${name} is set to ${asked} \u2014 nothing there`);
  }
  for (const candidate of CHROME_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    "no Chrome found \u2014 set CHROME_PATH. Looked in:\n  " + CHROME_CANDIDATES.join("\n  ")
  );
}
async function devtoolsEndpoint(dir, proc) {
  const file = path.join(dir, "DevToolsActivePort");
  const deadline = Date.now() + 3e4;
  for (; ; ) {
    if (proc.exitCode !== null) throw new Error(`chrome exited (${proc.exitCode}) before it was ready`);
    try {
      const [port, wsPath] = readFileSync(file, "utf8").split("\n");
      if (port && wsPath) return `ws://127.0.0.1:${port.trim()}${wsPath.trim()}`;
    } catch (err) {
      if ((err instanceof Error && "code" in err && err.code === "ENOENT") === false) throw err;
    }
    if (Date.now() > deadline) throw new Error(`chrome did not write ${file} \u2014 no DevTools endpoint`);
    await sleep(50);
  }
}
async function until(b, expression, what, ms = 15e3) {
  const deadline = Date.now() + ms;
  let lastError;
  while (Date.now() < deadline) {
    try {
      if (await b.ev(expression, { timeoutMs: Math.max(1, deadline - Date.now()) })) return;
      lastError = void 0;
    } catch (error) {
      lastError = error;
    }
    const remaining = deadline - Date.now();
    if (remaining > 0) await sleep(Math.min(200, remaining));
  }
  throw new Error(`timed out waiting for ${what}${lastError ? `: ${lastError.message}` : ""}`);
}
async function throughTheDoor(b, origin, name, clientId = "browser") {
  await until(b, `location.origin === ${JSON.stringify(origin)}`, `the page to be at ${origin}`);
  await b.ev(`(async () => {
    await fetch("/api/door", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ carrier: "cookie" }) });
    const r = await fetch("/api/ops", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ canvasId: null, clientId: ${JSON.stringify(clientId)},
        op: { type: "actor.claim", name: ${JSON.stringify(name)} } }) });
    const j = await r.json();
    if (!j.envelope) throw new Error("the door did not hand out an identity: " + JSON.stringify(j).slice(0, 200));
    localStorage.setItem("isocan.identity", JSON.stringify(j.envelope.actor));
    return true;
  })()`);
}
function cdpChannel(socket, label, timeoutMs) {
  let nextId = 0, stopped = null;
  const pending = /* @__PURE__ */ new Map(), waiters = /* @__PURE__ */ new Map(), listeners = /* @__PURE__ */ new Map();
  const deadline = (ms) => {
    if (!Number.isFinite(ms) || ms <= 0 || ms > 2 ** 31 - 1) throw new Error("CDP timeoutMs must be a positive finite timer duration");
    return ms;
  };
  deadline(timeoutMs);
  const waiting = (description, ms, remove) => {
    deadline(ms);
    let resolve, reject;
    const promise = new Promise((yes, no) => {
      resolve = yes;
      reject = no;
    });
    promise.catch(() => {
    });
    const timer = setTimeout(() => finish(new Error(`${label} CDP timed out waiting for ${description} after ${ms}ms`)), ms);
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      remove();
      if (error) reject(error);
      else resolve(value);
    };
    return { promise, finish };
  };
  const fail = (error) => {
    if (stopped) return;
    stopped = error;
    opening.finish(error);
    for (const entry of [...pending.values()]) entry.finish(error);
    for (const group of [...waiters.values()]) for (const entry of [...group]) entry.finish(error);
    listeners.clear();
    socket.off("message", message);
  };
  const onOpen = () => opening.finish();
  const opening = waiting("socket opening", timeoutMs, () => socket.off("open", onOpen));
  const onError = (error) => fail(new Error(`${label} CDP socket error: ${error.message}`));
  const onClose = () => {
    fail(new Error(`${label} CDP socket closed`));
    socket.off("close", onClose);
    socket.off("error", onError);
  };
  const message = (data) => {
    let m;
    try {
      m = JSON.parse(data.toString());
    } catch (error) {
      fail(new Error(`${label} CDP invalid reply: ${error.message}`));
      return;
    }
    if (m.id) {
      pending.get(m.id)?.finish(m.error ? new Error(`${label} CDP ${JSON.stringify(m.error)}`) : null, m.result);
      return;
    }
    for (const listener of listeners.get(m.method) ?? []) listener(m.params, m.sessionId);
    for (const entry of [...waiters.get(m.method) ?? []]) entry.finish(null, m.params);
  };
  socket.on("open", onOpen);
  socket.on("error", onError);
  socket.on("close", onClose);
  socket.on("message", message);
  if (socket.readyState === 1) onOpen();
  else if (socket.readyState >= 2) onClose();
  return {
    opened: opening.promise,
    send: (method, params = {}, sessionId, { timeoutMs: ms = timeoutMs } = {}) => {
      if (stopped) return Promise.reject(stopped);
      if (socket.readyState !== 1) return Promise.reject(new Error(`${label} CDP socket is not open`));
      const id = ++nextId;
      const entry = waiting(method, ms, () => pending.delete(id));
      pending.set(id, entry);
      try {
        socket.send(JSON.stringify({ id, method, params, ...sessionId ? { sessionId } : {} }), (error) => {
          if (error) entry.finish(new Error(`${label} CDP ${method} send failed: ${error.message}`));
        });
      } catch (error) {
        entry.finish(error);
      }
      return entry.promise;
    },
    once: (method, { timeoutMs: ms = timeoutMs } = {}) => {
      if (stopped) {
        const promise = Promise.reject(stopped);
        promise.catch(() => {
        });
        return promise;
      }
      if (!waiters.has(method)) waiters.set(method, /* @__PURE__ */ new Set());
      const group = waiters.get(method);
      const entry = waiting(`event ${method}`, ms, () => {
        group.delete(entry);
        if (!group.size) waiters.delete(method);
      });
      group.add(entry);
      return entry.promise;
    },
    on: (method, listener) => {
      if (stopped) throw stopped;
      if (!listeners.has(method)) listeners.set(method, /* @__PURE__ */ new Set());
      const group = listeners.get(method);
      group.add(listener);
      return () => {
        group.delete(listener);
        if (!group.size && listeners.get(method) === group) listeners.delete(method);
      };
    },
    dispose: () => fail(new Error(`${label} CDP connection disposed`))
  };
}
async function browser({ proxyServer = null, args = [], headless = true, timeoutMs = 3e4 } = {}) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2 ** 31 - 1) throw new Error("CDP timeoutMs must be a positive finite timer duration");
  if (proxyServer !== null && !/^http:\/\/127\.0\.0\.1:\d+$/.test(proxyServer)) throw new Error("Browser proxy must be an owned loopback endpoint");
  const { default: WebSocket } = await import("./wrapper-NLO6HWLI.mjs").catch(
    () => import(new URL("../../node_modules/ws/index.js", import.meta.url).href)
  );
  const dir = mkdtempSync(path.join(tmpdir(), "isocan-cdp-"));
  const proc = spawn(chromeOrDie(), [
    ...headless ? ["--headless=new"] : [],
    "--remote-debugging-port=0",
    `--user-data-dir=${dir}`,
    "--no-first-run",
    "--hide-scrollbars",
    "--disable-features=MacAppCodeSignClone",
    ...proxyServer ? [`--proxy-server=${proxyServer}`, "--proxy-bypass-list=<-loopback>", "--disable-quic", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"] : [],
    ...args,
    "about:blank"
  ], { stdio: "ignore" });
  const sockets = [];
  try {
    return await drive(proc, dir, WebSocket, sockets, timeoutMs);
  } catch (err) {
    for (const socket of sockets) {
      socket.on("error", () => {
      });
      socket.terminate();
    }
    proc.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}
async function drive(proc, dir, WebSocket, sockets, timeoutMs) {
  const endpoint = await devtoolsEndpoint(dir, proc);
  const browserWs = new WebSocket(endpoint, { maxPayload: 1 << 28 });
  sockets.push(browserWs);
  const browserChannel = cdpChannel(browserWs, "browser", timeoutMs);
  await browserChannel.opened;
  const bsend = browserChannel.send;
  const { targetId } = await bsend("Target.createTarget", { url: "about:blank" });
  const { targetInfos } = await bsend("Target.getTargets");
  const mine = targetInfos.find((t) => t.targetId === targetId);
  if (!mine) throw new Error("chrome would not make a page target");
  const wsUrl = endpoint.replace(/\/devtools\/browser\/.*$/, `/devtools/page/${targetId}`);
  const ws = new WebSocket(wsUrl, { maxPayload: 1 << 28 });
  sockets.push(ws);
  const pageChannel = cdpChannel(ws, "page", timeoutMs);
  await pageChannel.opened;
  let errors = [];
  pageChannel.on("Runtime.exceptionThrown", (params) => errors.push((params.exceptionDetails?.exception?.description ?? "").split("\n")[0]));
  const send = pageChannel.send;
  await send("Page.enable");
  await send("Runtime.enable");
  let closing;
  return {
    send,
    /** The Chrome process, so a caller can read its process tree's memory. */
    pid: proc.pid,
    /** Observe every occurrence, including requests for images and frames.
     * Return an unsubscribe function so a journey can bound its observation. */
    on: pageChannel.on,
    /**
     * **Arm a listener for one CDP event, BEFORE the thing that causes it.**
     *
     * The order is the whole point: arming after `Page.navigate` is a race
     * that a fast load wins, and the symptom of losing it is a wait that
     * never ends. So callers arm, then act, then await.
     */
    once: pageChannel.once,
    ev: async (e, options) => {
      const r = await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }, void 0, options);
      if (r.exceptionDetails) {
        const d = r.exceptionDetails;
        throw new Error(`probe threw: ${d.exception?.description ?? d.text}`.split("\n")[0]);
      }
      return r.result?.value;
    },
    takeErrors: () => {
      const e = errors;
      errors = [];
      return e;
    },
    close: () => closing ??= (async () => {
      pageChannel.dispose();
      browserChannel.dispose();
      await Promise.all([ws, browserWs].map((socket) => new Promise((resolve) => {
        if (socket.readyState === WebSocket.CLOSED) return resolve();
        const done = () => {
          clearTimeout(timer);
          socket.off("close", done);
          resolve();
        };
        const timer = setTimeout(() => {
          socket.terminate();
          done();
        }, 500);
        socket.once("close", done);
        try {
          socket.close();
        } catch {
          socket.terminate();
          done();
        }
      })));
      const alive = () => proc.exitCode === null && proc.signalCode === null;
      const stop = (signal) => new Promise((resolve) => {
        if (!alive()) return resolve();
        const done = () => {
          clearTimeout(timer);
          proc.off("exit", done);
          resolve();
        };
        const timer = setTimeout(done, 2e3);
        proc.once("exit", done);
        proc.kill(signal);
      });
      await stop("SIGTERM");
      if (alive()) await stop("SIGKILL");
      if (alive()) throw new Error("the owned Chrome process did not exit");
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    })()
  };
}

export {
  until,
  throughTheDoor,
  browser
};
