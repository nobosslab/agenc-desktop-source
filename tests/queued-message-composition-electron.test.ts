import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { expect, it } from "vitest";

const repo = resolve(import.meta.dirname, "..");
const electron = createRequire(import.meta.url)("electron") as string;

// Only Chromium itself shows how its composition marks keys, and in which order focus leaves and a word ends.
it("keeps a queued message open while Chromium composes text, then saves or cancels once", async () => {
  const directory = await mkdtemp(join(tmpdir(), "agenc-queue-composition-"));
  try {
    await build({ stdin: { contents: String.raw`
      import React from 'react';import{createRoot}from'react-dom/client';import{flushSync}from'react-dom';
      import{QueuedMessages,editQueuedMessage}from'./src/renderer/src/components/QueuedMessages.tsx';
      const root=createRoot(document.getElementById('root'));let log,revision=0;
      const other=name=>(...args)=>log.other.push([name,...args]);
      function Queue(){const[items,setItems]=React.useState([{id:'a',text:'First request'},{id:'b',text:'Second request'},{id:'c',text:'Third request'}]);
        return<QueuedMessages items={items} onEdit={(id,text)=>{log.edits.push([id,text]);setItems(items.map(item=>item.id===id?editQueuedMessage(item,text):item))}}
          onSteer={other('steer')} onRemove={other('remove')} onSideChat={other('side')} onDisableQueueing={other('off')} onReorder={other('move')}/>}
      const inEditor=event=>event.target instanceof Element&&event.target.matches('.queue-input');
      window.addEventListener('keydown',event=>{if(inEditor(event))log.keys.push([event.key,event.isComposing])},true);
      window.addEventListener('keydown',event=>log.above.push(event.key));
      for(const type of['blur','compositionend'])window.addEventListener(type,event=>{if(inEditor(event))log.order.push(type)},true);
      window.fixture={
        open:()=>{log={edits:[],other:[],keys:[],above:[],order:[]};flushSync(()=>root.render(<Queue key={++revision}/>));
          flushSync(()=>document.querySelectorAll('[title="More"]')[1].click());flushSync(()=>document.querySelector('.queue-menu-item').click());
          document.querySelector('.queue-input').select()},
        snap:()=>({value:document.querySelector('.queue-input')?.value??null,shown:[...document.querySelectorAll('.queue-text')].map(node=>node.textContent),...JSON.parse(JSON.stringify(log))}),
      };
    `, resolveDir: repo, loader: "jsx" }, bundle: true, platform: "browser", format: "iife", outfile: join(directory, "renderer.js"), logLevel: "silent" });
    await writeFile(join(directory, "index.html"), '<!doctype html><html><meta charset="utf-8"><button id="outside">Outside</button><div id="root"></div><script src="renderer.js"></script></html>');
    await writeFile(join(directory, "main.cjs"), String.raw`
      const{app,BrowserWindow}=require('electron'),path=require('node:path');
      app.setPath('userData',path.join(__dirname,'profile'));app.commandLine.appendSwitch('disable-gpu');
      app.whenReady().then(async()=>{let win;try{
        win=new BrowserWindow({show:false,width:700,height:500,webPreferences:{offscreen:true,backgroundThrottling:false,sandbox:true}});
        await win.loadFile(path.join(__dirname,'index.html'));
        const cdp=win.webContents.debugger;cdp.attach('1.3');
        const js=s=>win.webContents.executeJavaScript('(()=>{'+s+'})()',true),snap=()=>js('return window.fixture.snap()');
        const send=async(...args)=>{await cdp.sendCommand(...args);await new Promise(r=>setTimeout(r,60))};
        const key=async key=>{for(const type of['rawKeyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:{Enter:13,Escape:27}[key]})};
        const click=async()=>{const p=await js('const r=document.getElementById("outside").getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}');
          for(const type of['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...p})};
        await send('Emulation.setFocusEmulationEnabled',{enabled:true});
        const results={};
        for(const last of['Enter','Escape','click']){
          await js('window.fixture.open()');
          await send('Input.imeSetComposition',{text:'にほん',selectionStart:3,selectionEnd:3});
          await key('Enter');await key('Escape');await key('Escape');
          const result=results[last]={composing:await snap()};
          if(result.composing.value===null)continue;
          if(last==='click')await click();
          else{await send('Input.insertText',{text:'日本'});result.picked=await snap();if(result.picked.value!==null)await key(last)}
          result.done=await snap();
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
    const { Enter, Escape, click } = results;
    const composingKeys = [["Enter", true], ["Escape", true], ["Escape", true]];
    for (const { composing } of [Enter, Escape, click]) {
      // The composing Escape goes no further than the editor.
      expect(composing).toEqual({ value: "にほん", shown: ["First request", "Third request"], edits: [], other: [], keys: composingKeys, above: ["Enter"], order: [] });
    }
    expect(Enter.picked).toMatchObject({ value: "日本", edits: [] });
    expect(Enter.done).toMatchObject({ value: null, edits: [["b", "日本"]], other: [], shown: ["First request", "日本", "Third request"], keys: [...composingKeys, ["Enter", false]] });
    expect(Escape.picked).toMatchObject({ value: "日本", edits: [] });
    expect(Escape.done).toMatchObject({ value: null, edits: [], other: [], shown: ["First request", "Second request", "Third request"], keys: [...composingKeys, ["Escape", false]] });
    // A click elsewhere ends the word first, so the edit saves as it always did.
    expect(click.done).toMatchObject({ value: null, edits: [["b", "にほん"]], other: [], shown: ["First request", "にほん", "Third request"], order: ["compositionend", "blur"] });
  } finally { await rm(directory, { recursive: true, force: true }); }
}, 30000);
