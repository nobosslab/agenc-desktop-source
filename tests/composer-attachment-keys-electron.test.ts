/** Removing attachments with real key presses, in a window: Enter, Space, an Enter held too long, and another key held after it. */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { expect, it } from "vitest";

const repo = resolve(import.meta.dirname, "..");
const electron = createRequire(import.meta.url)("electron") as string;

it("keeps keyboard focus in the composer, and a held Enter removes one file and sends nothing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "agenc-attachment-keys-"));
  try {
    await build({ stdin: { contents: String.raw`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {Composer} from './src/renderer/src/components/Composer.tsx';
      import {settingsCache} from './src/renderer/src/settingsData.ts';
      import './src/renderer/styles.css';
      import './src/renderer/src/look/composer.css';
      window.agenc=new Proxy({timeline:true,platform:'darwin'},{get:(target,key)=>key in target?target[key]:()=>Promise.resolve(null)});
      settingsCache.plugins={plugins:[],skills:[]};
      const sent=[];
      const draft={text:'Read these',attachments:['/work/notes.md','/work/memo.mp3','/work/plan.txt','/work/sheet.csv'],
        voiceNotes:{'/work/memo.mp3':{path:'/work/memo.mp3',mimeType:'audio/mpeg',durationMs:1200,status:'ready',transcript:'Call the printer'}}};
      createRoot(document.getElementById('root')).render(<div className="app"><main className="main">
        <Composer running={false} disabled={false} onSend={content=>{sent.push(content);return true;}} onStop={()=>{}} draftTransfer={{id:'kept',draft}}/>
      </main></div>);
      window.focusRemove=name=>document.querySelector('[aria-label="Remove '+name+'"]').focus();
      window.snap=()=>({
        focus:document.activeElement.getAttribute('aria-label'),visible:document.activeElement.matches(':focus-visible'),
        files:[...document.querySelectorAll('.composer-attachment-name')].map(name=>name.textContent),
        text:document.querySelector('.composer textarea').value,sent:sent.length,
      });
    `, resolveDir: repo, sourcefile: "attachment-keys-fixture.jsx", loader: "jsx" }, bundle: true,
      outfile: join(directory, "renderer.js"), format: "iife", platform: "browser", logLevel: "silent",
      loader: { ".woff2": "dataurl", ".woff": "dataurl", ".ttf": "dataurl", ".svg": "dataurl", ".png": "dataurl" } });
    await writeFile(join(directory, "index.html"), '<!doctype html><html class="platform-mac tl-motion tl-look"><head><meta charset="utf-8"><link rel="stylesheet" href="renderer.css"></head><body><div id="root"></div><script src="renderer.js"></script></body></html>');
    await writeFile(join(directory, "main.cjs"), String.raw`
      const {app,BrowserWindow}=require('electron'),path=require('node:path');
      app.setPath('userData',path.join(__dirname,'profile'));
      app.commandLine.appendSwitch('disable-gpu');
      app.whenReady().then(async()=>{
        const win=new BrowserWindow({width:900,height:700,show:false,webPreferences:{sandbox:true,contextIsolation:true,offscreen:true,backgroundThrottling:false}});
        win.webContents.session.webRequest.onBeforeRequest((request,callback)=>callback({cancel:/^(https?|wss?):/i.test(request.url)}));
        const js=source=>win.webContents.executeJavaScript(source,true);
        const snap=async()=>{await new Promise(done=>setTimeout(done,60));return js('window.snap()');};
        const down=(keyCode,modifiers=[])=>{
          win.webContents.sendInputEvent({type:'keyDown',keyCode,modifiers});
          win.webContents.sendInputEvent({type:'char',keyCode:({Enter:'\r',Space:' '})[keyCode]??keyCode,modifiers});
        };
        const up=keyCode=>win.webContents.sendInputEvent({type:'keyUp',keyCode});
        const held=(keyCode='Enter')=>{for(let time=0;time<3;time++)down(keyCode,['isAutoRepeat']);};
        try{
          await win.loadFile(path.join(__dirname,'index.html'));
          win.webContents.debugger.attach('1.3');
          await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
          await snap();const out={};
          await js('window.focusRemove("notes.md")');down('Enter');out.enter=await snap();
          held();out.held=await snap();up('Enter');
          await js('window.focusRemove("sheet.csv")');down('Space');up('Space');out.space=await snap();
          down('Enter');up('Enter');out.again=await snap();
          down('Enter');out.last=await snap();
          held();out.lastHeld=await snap();up('Enter');
          await win.webContents.insertText('!');out.typed=await snap();
          // Typed with focus outside the composer, a key lands in the message and repeats there.
          await js('document.activeElement.blur()');down('-');held('-');up('-');out.outside=await snap();
          down('Enter');up('Enter');out.sent=await snap();
          await new Promise(done=>process.stdout.write('KEYS_RESULT:'+JSON.stringify(out)+'\n',done));
          app.quit();
        }catch(error){console.error(error);app.exit(1);}
      });
    `);
    const output = await new Promise<string>((resolveRun, reject) => {
      const child = spawn(electron, [join(directory, "main.cjs")], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "" }, stdio: ["ignore", "pipe", "pipe"] });
      let log = "";
      child.stdout.on("data", data => { log += String(data); });
      child.stderr.on("data", data => { log += String(data); });
      const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`Attachment keys timed out: ${log}`)); }, 45_000);
      child.on("error", error => { clearTimeout(timer); reject(error); });
      child.on("exit", code => { clearTimeout(timer); code === 0 ? resolveRun(log) : reject(new Error(log)); });
    });
    const at = (focus: string, files: string[], text = "Read these", sent = 0) => ({ focus, visible: true, files, text, sent });
    expect(JSON.parse(output.split("KEYS_RESULT:")[1]!.split("\n")[0]!)).toEqual({
      enter: at("Remove memo.mp3", ["memo.mp3", "plan.txt", "sheet.csv"]),
      held: at("Remove memo.mp3", ["memo.mp3", "plan.txt", "sheet.csv"]),
      space: at("Remove plan.txt", ["memo.mp3", "plan.txt"]),
      again: at("Remove memo.mp3", ["memo.mp3"]),
      last: at("Message", []),
      lastHeld: at("Message", []),
      typed: at("Message", [], "Read these!"),
      outside: at("Message", [], "Read these!----"),
      sent: at("Message", [], "", 1),
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 60_000);
