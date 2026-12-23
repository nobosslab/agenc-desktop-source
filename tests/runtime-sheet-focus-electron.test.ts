/** The local runtime dialog in a real window, where the browser itself moves focus between the buttons. */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { expect, it } from "vitest";

const repo = resolve(import.meta.dirname, "..");
const electron = createRequire(import.meta.url)("electron") as string;

it("keeps real Tab presses inside the runtime dialog and chooses only on request", async () => {
  const directory = await mkdtemp(join(tmpdir(), "agenc-runtime-sheet-"));
  try {
    await build({ stdin: { contents: String.raw`
      import React from "react";
      import { createRoot } from "react-dom/client";
      import { flushSync } from "react-dom";
      import { RuntimeSheet } from "./src/renderer/src/components/RuntimeSheet.tsx";
      import "./src/renderer/styles.css";
      const root = createRoot(document.getElementById("root"));
      const option = (kind, label) => ({ kind, label, note: "Fixture", method: "download", url: "https://example.test/runtime", automatic: true });
      const all = [option("ollama", "Runtime A"), option("lmstudio", "Runtime B")];
      let calls = [], round = 0;
      window.fixture = {
        open: count => { calls = []; round++; flushSync(() => root.render(<RuntimeSheet key={round} options={all.slice(0, count)} modelLabel="Fixture 7B" onChoose={choice => calls.push(choice?.kind ?? null)} />)); },
        close: () => { calls = []; flushSync(() => root.render(null)); },
        snap: () => ({ focus: document.activeElement.closest("button")?.querySelector(".perm-choice-label")?.textContent ?? document.activeElement.id, calls }),
      };
    `, resolveDir: repo, loader: "jsx", sourcefile: "runtime-sheet-fixture.jsx" },
      bundle: true, platform: "browser", format: "iife", outfile: join(directory, "page.js"), logLevel: "silent",
      loader: { ".woff2": "dataurl", ".woff": "dataurl", ".ttf": "dataurl", ".svg": "dataurl", ".png": "dataurl" } });
    await writeFile(join(directory, "index.html"), '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="page.css"></head><body><button id="one">One</button><button id="two">Two</button><div id="root"></div><button id="three">Three</button><script src="page.js"></script></body></html>');
    await writeFile(join(directory, "main.cjs"), String.raw`
      const { app, BrowserWindow } = require("electron");
      app.setPath("userData", process.env.RUNTIME_SHEET_PROFILE);
      app.whenReady().then(async () => {
        try {
          const win = new BrowserWindow({ width: 900, height: 700, show: false, webPreferences: { sandbox: true, contextIsolation: true, offscreen: true, backgroundThrottling: false } });
          win.webContents.session.webRequest.onBeforeRequest((request, done) => done({ cancel: /^(https?|wss?):/i.test(request.url) }));
          const js = source => win.webContents.executeJavaScript("(() => {" + source + "})()", true);
          const snap = async () => { await js("return new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))"); return js("return window.fixture.snap()"); };
          const key = async (keyCode, modifiers = []) => {
            win.webContents.focus();
            for (const type of ["keyDown", "keyUp"]) win.webContents.sendInputEvent({ type, keyCode, modifiers });
            return snap();
          };
          const tabs = async (...shifts) => { const seen = [(await snap()).focus]; for (const shift of shifts) seen.push((await key("Tab", shift ? ["shift"] : [])).focus); return seen; };
          await win.loadFile(process.env.RUNTIME_SHEET_HTML);
          const out = {};
          await js("window.fixture.open(2)");
          out.forward = await tabs(false, false, false);
          out.backward = await tabs(true, true, true);
          out.unanswered = (await snap()).calls;
          await js("document.activeElement.blur()");
          out.blurred = await tabs(false);
          await js("document.getElementById('one').focus()");
          out.outside = await tabs(false);
          await js("window.fixture.open(2)");
          await key("Tab");
          out.chosen = await key("Space");
          await js("window.fixture.open(2)");
          out.escaped = await key("Escape");
          await js("window.fixture.open(0)");
          out.single = await tabs(false, true);
          out.singleUnanswered = (await snap()).calls;
          await js("window.fixture.close(); document.getElementById('two').focus()");
          out.closed = await tabs(false, true);
          out.closedEscape = (await key("Escape")).calls;
          await new Promise(done => process.stdout.write("RESULT:" + JSON.stringify(out) + "\n", done));
          app.exit(0);
        } catch (error) { process.stderr.write(String(error && error.stack || error)); app.exit(1); }
      });
    `);
    const output = await new Promise<string>((done, reject) => {
      const headless = process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY ? ["--ozone-platform=headless", "--no-sandbox"] : [];
      const child = spawn(electron, [...headless, "--disable-gpu", join(directory, "main.cjs")], { cwd: repo, stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "", RUNTIME_SHEET_PROFILE: join(directory, "profile"), RUNTIME_SHEET_HTML: join(directory, "index.html") } });
      let stdout = "", stderr = "";
      const timer = setTimeout(() => child.kill("SIGKILL"), 50_000);
      child.stdout.on("data", chunk => { stdout += String(chunk); });
      child.stderr.on("data", chunk => { stderr += String(chunk); });
      child.on("error", error => { clearTimeout(timer); reject(error); });
      child.on("close", (code, signal) => { clearTimeout(timer); code === 0 ? done(stdout) : reject(Error(`Runtime sheet page exited ${code} (${signal}): ${stderr}`)); });
    });
    const line = output.split("\n").find(row => row.startsWith("RESULT:"));
    if (line === undefined) throw Error(`No runtime sheet result\n${output}`);
    expect(JSON.parse(line.slice("RESULT:".length))).toEqual({
      forward: ["Runtime A", "Runtime B", "Not now", "Runtime A"],
      backward: ["Runtime A", "Not now", "Runtime B", "Runtime A"],
      unanswered: [],
      blurred: ["", "Runtime A"],
      outside: ["one", "two"],
      chosen: { focus: "Runtime B", calls: ["lmstudio"] },
      escaped: { focus: "Runtime A", calls: [null] },
      single: ["Not now", "Not now", "Not now"],
      singleUnanswered: [],
      closed: ["two", "three", "two"],
      closedEscape: [],
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 60_000);
