import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChatMessage } from '@tensorpass/aiconnect';
import { withinRequestBudget } from './transcriptBudget.ts';

const image = (size: number) => ({ type: 'image' as const, url: `data:image/webp;base64,${'A'.repeat(size)}` });
const pdf = { type: 'file' as const, name: 'menu.pdf', url: `data:application/pdf;base64,${'B'.repeat(500)}` };

test('keeps a conversation that fits as it is', () => {
  const messages: ChatMessage[] = [{ role: 'system', content: 'Help' }, { role: 'user', content: [image(10)] }];
  assert.equal(withinRequestBudget(messages, 1000), messages);
});

test('replaces the oldest attachments with notes until the request fits, and keeps the last question', () => {
  const messages: ChatMessage[] = [
    { role: 'system', content: 'Help' },
    { role: 'user', content: [{ type: 'text', text: 'Look' }, image(600), pdf] },
    { role: 'assistant', content: 'A cat' },
    { role: 'user', content: [image(600)] },
  ];
  const fitted = withinRequestBudget(messages, 1000);
  assert.deepEqual(fitted[1], {
    role: 'user',
    content: [
      { type: 'text', text: 'Look' },
      { type: 'text', text: '[An image the visitor attached earlier]' },
      { type: 'text', text: '[menu.pdf, a file the visitor attached earlier]' },
    ],
  });
  assert.deepEqual(fitted[3], messages[3]);
});

// The budget as it was first written, which measured the whole request after each message: the reference the
// budget must still match.
function measuredWhole(messages: ChatMessage[], budget: number): ChatMessage[] {
  let fitted = messages;
  for (let index = 0; index < fitted.length - 1 && JSON.stringify(fitted).length > budget; index += 1) {
    const message = fitted[index];
    if (message.role === 'user' && typeof message.content !== 'string') {
      fitted = fitted.with(index, withinRequestBudget([message, { role: 'user', content: '' }], 0)[0]);
    }
  }
  return fitted;
}

// Conversations of questions with and without attachments, answers and tool results, drawn with a fixed seed.
function conversations(count: number): ChatMessage[][] {
  let state = 7;
  const next = (below: number) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * below);
  };
  const message = (): ChatMessage => {
    switch (next(5)) {
      case 0:
        return { role: 'user', content: [{ type: 'text', text: 'Look' }, image(next(400))] };
      case 1:
        return { role: 'user', content: [pdf, image(next(200))] };
      case 2:
        return { role: 'user', content: 'Which one?' };
      case 3:
        return { role: 'tool', toolCallId: 'c1', name: 'search', content: 'x'.repeat(next(100)) };
      default:
        return { role: 'assistant', content: 'An answer' };
    }
  };
  return Array.from({ length: count }, () => [
    { role: 'system', content: 'Help' },
    ...Array.from({ length: next(12) }, message),
  ]);
}

test('replaces the same attachments as measuring the whole request after each message did', () => {
  for (const messages of conversations(500)) {
    for (const budget of [0, 300, 800, 2000, 100_000]) {
      assert.deepEqual(withinRequestBudget(messages, budget), measuredWhole(messages, budget));
    }
  }
});

// Measured whole after each message, this conversation of 18 MB was written to JSON again for each of its 361
// messages, 28 s on a busy machine. Measured once, each message is written once and each note that replaces one once
// more, so the characters written stay under twice the conversation's size. A count of characters holds on a busy
// machine, where a time bound fails.
test('a long conversation with photos is measured once, not once per message', (t) => {
  const question = (at: number): ChatMessage => ({
    role: 'user', content: [{ type: 'text', text: `q${at}` }, image(300_000)],
  });
  const answer: ChatMessage = { role: 'assistant', content: 'answer '.repeat(200) };
  const answers = Array.from({ length: 5 }, () => answer);
  const messages = [...Array.from({ length: 60 }, (_, at) => [question(at), ...answers]).flat(), question(60)];
  const whole = JSON.stringify(messages).length;
  const write = JSON.stringify;
  let written = 0;
  t.mock.method(JSON, 'stringify', (...args: Parameters<typeof JSON.stringify>) => {
    const text = write(...args);
    written += text.length;
    return text;
  });
  const fitted = withinRequestBudget(messages);
  t.mock.restoreAll();
  assert.ok(fitted.some((message, index) => message !== messages[index]), 'the conversation is over the budget');
  assert.ok(written < 2 * whole, `${written} characters written for a conversation of ${whole}`);
});
