// A visitor signed in with OpenRouter on an earlier visit attaches a photo to a question. OpenRouter is played by
// the test: its model catalog lists the model's input modalities as it does live, and the chat answers in one
// piece. The module asks the catalog what the model reads, sends a photo only to a model that reads images, and
// tells the visitor when the model does not.

import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import { CORS } from './playedGateway.ts';

// The 1 by 1 PNG of a red pixel.
const RED_PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64',
);

const ANSWER = `data: ${JSON.stringify({ choices: [{ delta: { content: 'A red square.' }, finish_reason: 'stop' }] })}`
  + '\n\ndata: [DONE]\n\n';

interface Played {
  catalog: string[];
  chats: Record<string, unknown>[];
}

// OpenRouter with a model whose catalog entry lists `inputModalities`, as https://openrouter.ai/openapi.yaml
// describes `/models/{author}/{slug}/endpoints`.
async function playOpenRouter(context: BrowserContext, inputModalities: string[]): Promise<Played> {
  const played: Played = { catalog: [], chats: [] };
  await context.route('https://openrouter.ai/api/v1/models/**', (route) => {
    played.catalog.push(route.request().url());
    return route.fulfill({ headers: CORS, json: { data: {
      id: 'openrouter/auto', architecture: { input_modalities: inputModalities, output_modalities: ['text'] },
    } } });
  });
  await context.route('https://openrouter.ai/api/v1/chat/completions', (route) => {
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: CORS });
    }
    played.chats.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ headers: { ...CORS, 'content-type': 'text/event-stream' }, body: ANSWER });
  });
  return played;
}

async function signedInWithOpenRouter(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('aiconnect:web-account', JSON.stringify({ account: 'openrouter', key: 'sk-or-v1-played' }));
  });
}

async function askWithPhoto(page: Page) {
  await page.goto('/?module=inline&attachments');
  await page.locator('.aic-composer input[type="file"]').setInputFiles({
    name: 'cover.png', mimeType: 'image/png', buffer: RED_PIXEL,
  });
  await expect(page.locator('.aic-chip')).toHaveCount(1);
  await page.locator('.aic-field-input').fill('What colour is this cover?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('.aic-answer')).toHaveText('A red square.');
}

const imagesSent = (chat: Record<string, unknown>) => JSON.stringify(chat.messages).match(/"type":"image_url"/g)?.length ?? 0;

test('a photo stays out of the question to an OpenRouter model that reads text only, and the visitor is told', async ({
  page, context,
}) => {
  const played = await playOpenRouter(context, ['text']);
  await signedInWithOpenRouter(page);
  await askWithPhoto(page);
  expect(played.catalog).toEqual(['https://openrouter.ai/api/v1/models/openrouter/auto/endpoints']);
  expect(imagesSent(played.chats[0])).toBe(0);
  await expect(page.getByText('Images or pages not sent to OpenRouter, which does not read them: 1.')).toBeVisible();
});

test('a photo reaches an OpenRouter model whose catalog entry lists images', async ({ page, context }) => {
  const played = await playOpenRouter(context, ['text', 'image', 'file']);
  await signedInWithOpenRouter(page);
  await askWithPhoto(page);
  expect(imagesSent(played.chats[0])).toBe(1);
  await expect(page.getByText(/not sent to OpenRouter/)).toHaveCount(0);
});
