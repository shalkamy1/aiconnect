// The images of tool results in the Web Components page, whose chat reads the shop's tools from the demo's MCP
// server: its book_cover tool answers with the book's facts and a PNG of its cover. A played wallet answers with a
// call to the tool, then with text, and keeps what each chat sent it. A wallet that takes tool images receives the
// cover drawn again as WebP inside the tool result's envelope; an older wallet, and a page that sets
// tool-images="false", receive its JSON stand in. OpenRouter signed in on the page receives the cover in a user
// message after the tool message.

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { CORS } from './playedGateway.ts';

interface PlayedWindow extends Window {
  playedChats: { messages: { role: string; content: unknown }[] }[];
}

const COVER_CALL = { id: 'c1', name: 'book_cover', arguments: { title: 'Piranesi' } };

// A connected wallet whose link is `link`: its first chat calls the cover tool, and the next one answers.
async function playWallet(page: Page, link: Record<string, unknown>) {
  await page.addInitScript(({ walletLink, call }) => {
    const chats: unknown[] = [];
    const answer = (message: unknown, finishReason: string) => ({ message, finishReason, model: 'claude-test' });
    Object.assign(window, {
      playedChats: chats,
      aiwallet: {
        isAIWallet: true,
        host: 'extension',
        onLink: () => () => undefined,
        request: async (method: string, params: unknown, onEvent?: (event: unknown) => void) => {
          if (method === 'status' || method === 'connect') {
            return walletLink;
          }
          if (method !== 'chat') {
            return {};
          }
          chats.push(params);
          onEvent?.({ kind: 'start', providerName: 'Claude', model: 'claude-test' });
          if (chats.length === 1) {
            return answer({ role: 'assistant', content: '', toolCalls: [call] }, 'toolCalls');
          }
          onEvent?.({ kind: 'text', delta: 'A teal cover.' });
          return answer({ role: 'assistant', content: 'A teal cover.' }, 'stop');
        },
      },
    });
  }, { walletLink: { connected: true, providerName: 'Claude', model: 'claude-test', ...link }, call: COVER_CALL });
}

async function askForCover(page: Page, toolImages?: 'false') {
  await page.goto('/elements.html');
  const chat = page.locator('aiconnect-chat[variant="inline"]');
  if (toolImages) {
    await chat.evaluate((element, value) => element.setAttribute('tool-images', value), toolImages);
  }
  const field = chat.locator('.aic-field-input');
  await field.fill('What does the cover of Piranesi look like?');
  await field.press('Enter');
  await expect(chat.locator('.aic-answer')).toHaveText('A teal cover.');
}

async function coverResult(page: Page): Promise<unknown> {
  const chats = await page.evaluate(() => (window as unknown as PlayedWindow).playedChats);
  return chats[1].messages.at(-1)?.content;
}

// The size of an image given as a `data:` URL, as the browser decodes it.
const imageSize = (page: Page, url: string) => page.evaluate(async (address) => {
  const bitmap = await createImageBitmap(await (await fetch(address)).blob());
  return { width: bitmap.width, height: bitmap.height };
}, url);

const STAND_IN = /\{"content":\[\{"title":"Piranesi","author":"Susanna Clarke"\},\{"type":"image","mimeType":"image\/png","size":\d+,"data":"not included"\}\]\}/;

test('a wallet that takes tool images receives the cover drawn again inside the tool result\'s envelope', async ({
  page,
}) => {
  await playWallet(page, { reads: { image: true, pdf: true }, toolImages: true });
  await askForCover(page);
  const parts = await coverResult(page) as { type: string; text?: string; url?: string }[];
  expect(parts.map((part) => part.type)).toEqual(['text', 'image', 'text']);
  expect(parts[0].text).toMatch(/^<tool-result-[a-f0-9]{12}>\n\{"title":"Piranesi","author":"Susanna Clarke"\}$/);
  expect(parts[2].text).toMatch(/^<\/tool-result-[a-f0-9]{12}>$/);
  expect(parts[1].url).toMatch(/^data:image\/webp;base64,/);
  expect(await imageSize(page, parts[1].url!)).toEqual({ width: 400, height: 600 });
});

test('an older wallet receives the cover\'s stand in', async ({ page }) => {
  await playWallet(page, { reads: { image: true, pdf: true } });
  await askForCover(page);
  expect(await coverResult(page)).toMatch(STAND_IN);
});

test('a page with tool-images="false" gives a wallet that takes tool images the stand in', async ({ page }) => {
  await playWallet(page, { reads: { image: true, pdf: true }, toolImages: true });
  await askForCover(page, 'false');
  expect(await coverResult(page)).toMatch(STAND_IN);
});

const stream = (events: unknown[]) => events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')
  + 'data: [DONE]\n\n';

test('OpenRouter signed in on the page receives the cover in a user message after the tool message', async ({
  page, context,
}) => {
  const bodies: { messages: { role: string; content: unknown }[] }[] = [];
  await context.route('https://openrouter.ai/api/v1/models/**', (route) => route.fulfill({
    headers: CORS, json: { data: { id: 'openrouter/auto', architecture: { input_modalities: ['text', 'image'] } } },
  }));
  await context.route('https://openrouter.ai/api/v1/chat/completions', (route) => {
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: CORS });
    }
    bodies.push(route.request().postDataJSON());
    const call = { index: 0, id: 'c1', function: { name: 'book_cover', arguments: '{"title":"Piranesi"}' } };
    const events = bodies.length === 1
      ? [{ choices: [{ delta: { tool_calls: [call] }, finish_reason: 'tool_calls' }] }]
      : [{ choices: [{ delta: { content: 'A teal cover.' }, finish_reason: 'stop' }] }];
    return route.fulfill({ headers: { ...CORS, 'content-type': 'text/event-stream' }, body: stream(events) });
  });
  await page.addInitScript(() => localStorage.setItem('aiconnect:web-account',
    JSON.stringify({ account: 'openrouter', key: 'sk-or-v1-played' })));
  await askForCover(page);
  const [tool, images] = bodies[1].messages.slice(-2);
  expect(tool).toMatchObject({ role: 'tool', tool_call_id: 'c1' });
  expect(tool.content).toMatch(/^<tool-result-[a-f0-9]{12}>\n\{"title":"Piranesi".*\}\n<\/tool-result-[a-f0-9]{12}>$/);
  expect(images).toMatchObject({ role: 'user', content: [
    { type: 'text', text: 'The images the tool book_cover returned (c1):' },
    { type: 'image_url', image_url: { url: expect.stringMatching(/^data:image\/webp;base64,/) } },
  ] });
});
