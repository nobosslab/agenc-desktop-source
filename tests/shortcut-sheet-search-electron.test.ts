// The shortcuts sheet in a real window: the search has the focus, stays in place while the list gets shorter, and fits a narrow window.
import { expect, it } from "vitest";
import { measureInLook } from "./helpers/look-page.js";

interface Step { readonly rows: number; readonly top: number; readonly overflow: boolean; readonly inside: boolean }
interface Sheet { readonly focus: string | null; readonly full: Step; readonly one: Step; readonly none: Step; readonly cleared: Step; readonly focusAfter: string | null }

it("keeps the search in place and in focus at both widths", async () => {
  const results = await measureInLook<Sheet>(String.raw`
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { flushSync } from 'react-dom';
    import { useShortcutSheet } from './src/renderer/src/components/ShortcutSheet.tsx';
    import './src/renderer/modal-layout.css';
    import './src/renderer/src/look/keyboard.css';
    const settings = { shortcutNewSession: '', shortcutReconnect: '', shortcutModelPicker: '', modifiedSend: false };
    function Host() { const { show, sheet } = useShortcutSheet(settings); return <><button id="show" onClick={show}>Show</button>{sheet}</>; }
    const root = createRoot(document.getElementById('root'));
    const frame = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const focus = () => document.activeElement.getAttribute('aria-label');
    let opened = 0;
    window.measure = async () => {
      flushSync(() => root.render(<Host key={++opened} />));
      flushSync(() => document.getElementById('show').click());
      await frame();
      const dialog = document.querySelector('dialog'), field = dialog.querySelector('input'), list = dialog.querySelector('.shortcut-sheet-list');
      const type = async text => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, text);
        flushSync(() => field.dispatchEvent(new InputEvent('input', { bubbles: true })));
        await frame();
      };
      const step = () => {
        const box = dialog.getBoundingClientRect();
        const parts = [field, ...dialog.querySelectorAll('button, [role="status"] > p')].map(node => node.getBoundingClientRect());
        return { rows: dialog.querySelectorAll('dt').length, top: field.getBoundingClientRect().top,
          overflow: list.scrollWidth > list.clientWidth || dialog.scrollWidth > dialog.clientWidth,
          inside: parts.every(part => part.left >= box.left && part.right <= box.right && part.top >= box.top && part.bottom <= box.bottom) };
      };
      const first = focus(), full = step();
      list.scrollTop = 400;
      await type('ctrl+f6');
      const one = step();
      await type('teleport');
      const none = step();
      flushSync(() => [...dialog.querySelectorAll('button')].find(button => button.textContent === 'Clear search').click());
      await frame();
      return { focus: first, full, one, none, cleared: step(), focusAfter: focus() };
    };
  `, undefined, { focused: true, widths: [380, 900] });
  expect(Object.keys(results)).toHaveLength(8);
  for (const [name, sheet] of Object.entries(results)) {
    expect([sheet.focus, sheet.focusAfter], name).toEqual(["Search shortcuts", "Search shortcuts"]);
    expect([sheet.one.rows, sheet.none.rows], name).toEqual([1, 0]);
    expect(sheet.cleared, name).toEqual(sheet.full);
    for (const step of [sheet.full, sheet.one, sheet.none]) {
      expect(Math.abs(step.top - sheet.full.top), name).toBeLessThan(1);
      expect([step.overflow, step.inside], name).toEqual([false, true]);
    }
  }
}, 60_000);
