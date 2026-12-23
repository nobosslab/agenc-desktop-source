import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { expect, it } from "vitest";

const repo = resolve(import.meta.dirname, "..");
const electron = createRequire(import.meta.url)("electron") as string;

// The browser itself cancels a native dialog on Escape, so only a real window shows that a composing Escape leaves it open.
it("keeps the rename and group prompts open while Chromium composes text, then saves or cancels once", async () => {
  const directory = await mkdtemp(join(tmpdir(), "agenc-session-prompt-ime-"));
  try {
    await build({ stdin: { contents: String.raw`
      import React from 'react';import{createRoot}from'react-dom/client';import{flushSync}from'react-dom';
      import{SessionMenu}from'./src/renderer/src/components/SessionMenu.tsx';
      const root=createRoot(document.getElementById('root')),noop=()=>{};let calls;
      window.agenc={};
      window.addEventListener('keydown',event=>calls?.keys.push([event.key,event.isComposing]),true);
      window.fixture={
        open:(item,look)=>{
          window.agenc.timeline=look;calls={saved:[],closed:0,keys:[]};
          flushSync(()=>root.render(<SessionMenu key={item+look} session={{sessionId:'sample'}} running={false} meta={{title:'Old name',group:'Old group'}}
            anchor={{top:0,left:0}} trigger={document.getElementById('trigger')} onForkSession={noop} onTerminateSession={noop}
            onMetaChange={(id,patch)=>calls.saved.push([id,patch])} onClose={()=>{calls.closed++;root.render(null)}}/>));
          [...document.querySelectorAll('[role="menuitem"]')].find(node=>node.textContent===item).click();
        },
        select:()=>document.querySelector('.secret-input').select(),
        snap:()=>{const input=document.querySelector('.secret-input'),dialog=document.querySelector('dialog');
          return{open:!!input&&(!dialog||dialog.open),native:!!dialog,focused:!!input&&document.activeElement===input,value:input?.value??null,...JSON.parse(JSON.stringify(calls))}},
      };
    `, resolveDir: repo, loader: "jsx" }, bundle: true, platform: "browser", format: "iife", outfile: join(directory, "renderer.js"), logLevel: "silent" });
    await writeFile(join(directory, "index.html"), '<!doctype html><html><meta charset="utf-8"><button id="trigger">Options</button><div id="root"></div><script src="renderer.js"></script></html>');
    await writeFile(join(directory, "main.cjs"), String.raw`
      const{app,BrowserWindow}=require('electron'),path=require('node:path');
      app.setPath('userData',path.join(__dirname,'profile'));app.commandLine.appendSwitch('disable-gpu');
      app.whenReady().then(async()=>{let win;try{
        win=new BrowserWindow({show:false,width:700,height:500,webPreferences:{offscreen:true,backgroundThrottling:false,sandbox:true}});
        const js=s=>win.webContents.executeJavaScript('(()=>{'+s+'})()',true),pause=()=>new Promise(r=>setTimeout(r,80));
        await win.loadFile(path.join(__dirname,'index.html'));
        const cdp=win.webContents.debugger;cdp.attach('1.3');await cdp.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
        const key=async key=>{const code={Enter:13,Escape:27}[key];
          for(const type of['rawKeyDown','keyUp'])await cdp.sendCommand('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:code});await pause()};
        const snap=()=>js('return window.fixture.snap()'),results=[];
        for(const look of[false,true])for(const item of['Rename…','Move to group…'])for(const last of['Enter','Escape']){
          await js('window.fixture.open('+JSON.stringify(item)+','+look+')');await pause();
          await js('window.fixture.select()');
          await cdp.sendCommand('Input.imeSetComposition',{text:'にほん',selectionStart:3,selectionEnd:3});await pause();
          await key('Enter');await key('Escape');await key('Escape');
          const composing=await snap();
          if(composing.open){await cdp.sendCommand('Input.insertText',{text:'日本'});await pause();}
          const committed=await snap();
          if(committed.open)await key(last);
          results.push({look,item,last,composing,committed,done:await snap()});
          await pause();
        }
        await new Promise(done=>process.stdout.write('RESULT:'+JSON.stringify(results)+'\n',done));
      }catch(e){process.stderr.write(String(e.stack||e));process.exitCode=1}finally{win?.destroy();app.quit()}});
    `);
    const output = await new Promise<string>((done, reject) => {
      const child = spawn(electron, [join(directory, "main.cjs")], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "" }, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "", stderr = "";
      const timer = setTimeout(() => child.kill("SIGKILL"), 25000);
      child.stdout.on("data", chunk => stdout += String(chunk)); child.stderr.on("data", chunk => stderr += String(chunk));
      child.on("error", error => { clearTimeout(timer); reject(error); });
      child.on("close", code => { clearTimeout(timer); code === 0 ? done(stdout) : reject(Error(stderr)); });
    });
    const results = JSON.parse(output.split("\n").find(line => line.startsWith("RESULT:"))!.slice(7));
    expect(results).toHaveLength(8);
    const composingKeys = [["Enter", true], ["Escape", true], ["Escape", true]];
    for (const { look, item, last, composing, committed, done } of results) {
      const label = `${item} ${look ? "chat" : "classic"} look, ${last}`;
      expect(composing, label).toEqual({ open: true, native: look, focused: true, value: "にほん", saved: [], closed: 0, keys: composingKeys });
      expect(committed, label).toMatchObject({ open: true, value: "日本", saved: [], closed: 0 });
      const patch = item === "Rename…" ? { title: "日本", titleSource: "person" } : { group: "日本", pinned: false };
      expect(done, label).toMatchObject({ open: false, closed: 1, saved: last === "Enter" ? [["sample", patch]] : [], keys: [...composingKeys, [last, false]] });
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
}, 30000);
