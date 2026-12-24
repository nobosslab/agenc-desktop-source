/**
 * Remove and Undo take their own button off the page. In a real window the keyboard goes on from the control that
 * replaced it, an open edit below the removed comment keeps the cursor, and a double click on Undo never lands on
 * Send comments.
 */
import { expect, it } from "vitest";
import { measureInLook } from "./helpers/look-page.js";

interface Trip { readonly focus: string[]; readonly open: string[]; readonly under: string[]; readonly sent: number }

it("moves focus with Remove and Undo, and keeps Send comments away from the pointer", async () => {
  const result = await measureInLook<Trip>(String.raw`
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { flushSync } from 'react-dom';
    import { DiffReviewProvider, ReviewDraft, useDiffReview } from './src/renderer/src/components/DiffReview.tsx';
    let review, sent = 0;
    const Capture = () => { review = useDiffReview(); return null; };
    const root = createRoot(document.getElementById('root'));
    const draw = session => flushSync(() => root.render(<DiffReviewProvider sessionId={session} onSend={() => { sent++; return true; }} onReview={() => {}}>
      <Capture /><aside className="gitp" style={{ width: 340 }}><ReviewDraft /></aside></DiffReviewProvider>));
    const button = name => [...document.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') ?? node.textContent) === name);
    const now = () => document.activeElement === document.body ? 'body' : document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent;
    const press = name => { const node = button(name); node.focus(); flushSync(() => node.click()); return now(); };
    let run = 0;
    window.measure = () => {
      const start = () => { draw('undo-window-' + ++run); for (const text of ['One', 'Two', 'Three'])
        flushSync(() => review.add({ reference: text, scope: 'diff', excerpt: '+x', text })); };
      // What a second click at the same spot hits after Undo.
      const under = name => { press(name); const box = button('Undo').getBoundingClientRect(); press('Undo');
        return [box.top + 1, box.bottom - 1].map(y => document.elementFromPoint(box.left + box.width / 2, y)?.closest('button')?.textContent ?? 'none'); };
      start();
      const focus = [press('Remove comment 1'), press('Undo'), press('Remove comment 3'), press('Undo')];
      press('Edit comment 2');
      const open = [press('Remove comment 1'), press('Undo'), press('Remove comment 3'), press('Undo'), String(document.querySelectorAll('textarea').length)];
      start();
      const hits = [...under('Remove comment 2'), ...under('Remove comment 3')];
      press('Remove comment 1'); press('Remove comment 1'); hits.push(...under('Remove comment 1'));
      return { focus, open, under: hits, sent };
    };
  `, undefined, { focused: true });
  for (const [theme, trip] of Object.entries(result)) {
    // The next row moves under the pressed button, so removing several in a row stays possible.
    expect(trip.focus, theme).toEqual(["Remove comment 1", "Edit comment 1", "Undo", "Edit comment 3"]);
    expect(trip.open, theme).toEqual(["Edit comment 1", "Edit comment 2", "Undo", "Edit comment 3", "1"]);
    expect(trip.under, theme).toEqual(Array(6).fill("none"));
    expect(trip.sent, theme).toBe(0);
  }
}, 60_000);
