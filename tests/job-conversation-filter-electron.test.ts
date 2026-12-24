/** The filter's row over a job's messages may not push the message box or its buttons out of the card, which clips. */
import { expect, it } from "vitest";
import { measureInLook } from "./helpers/look-page.js";

interface Card { readonly count: number; readonly card: number; readonly last: number; readonly filter: number; readonly width: number }

it("keeps every button inside the card with the filter shown, in a wide and in a narrow window", async () => {
  const result = await measureInLook<readonly Card[]>(String.raw`
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import './src/renderer/market.css';
    import { JobConversation } from './src/renderer/src/components/market/JobConversation.tsx';
    const entries = (count) => Array.from({ length: count }, (_, i) => ({ author: i % 2 ? 'me' : 'buyer',
      message: { id: 'm' + i, kind: i % 2 ? 'progress' : 'question', parent: null, body: 'Message ' + i } }));
    createRoot(document.getElementById('root')).render(<div className="market-workspace">{[1, 12].map((count) =>
      <div key={count} data-count={count}><JobConversation entries={entries(count)} me="me" deadline={1} waiting={null} onSend={async () => {}} onEarlier={async () => {}} /></div>)}</div>);
    window.measure = () => [...document.querySelectorAll('[data-count]')].map((holder) => {
      const card = holder.querySelector('section').getBoundingClientRect();
      return { count: Number(holder.dataset.count), card: card.bottom, last: [...holder.querySelectorAll('button')].at(-1).getBoundingClientRect().bottom,
        filter: holder.querySelector('[role="group"]').getBoundingClientRect().width, width: card.width };
    });
  `, { light: "platform-mac tl-motion tl-look" }, { widths: [900, 420] });
  expect(Object.keys(result)).toEqual(["light 900", "light 420"]);
  for (const cards of Object.values(result)) {
    expect(cards.map(card => card.count)).toEqual([1, 12]);
    for (const { card, last, filter, width } of cards) {
      expect(last).toBeLessThanOrEqual(card);
      expect(filter).toBeLessThan(width / 2);
    }
  }
}, 60_000);
