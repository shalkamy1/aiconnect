// The images of tool results as the AI SDKs send them through `AiConnect.fetch`: the Anthropic SDK's tool_result
// blocks, the OpenAI SDK's function_call_output parts, Google Gen AI's functionResponse parts, and the Vercel AI SDK's
// `toModelOutput` with media through its Anthropic, Responses and Google providers. Each reaches the wallet as a tool
// message of parts on a connection that takes them, and is refused with a 400 on one that does not.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { GoogleGenAI } from '@google/genai';
import { generateText, jsonSchema, stepCountIs, tool } from 'ai';
import type { LanguageModel } from 'ai';
import OpenAI from 'openai';
import type { ConnectedState } from '../connectionState.ts';
import type { ChatRequest, ChatResponse, ProviderSession, ToolCall } from '../types.ts';
import { createWalletFetch } from './walletFetch.ts';

const PNG = 'iVBORw0KGgo=';
const COVER_URL = `data:image/png;base64,${PNG}`;
const COVER_CALL: ToolCall = { id: 'call_1', name: 'cover', arguments: {} };
const COVER_PARTS = [{ type: 'text', text: 'The cover of Dune' }, { type: 'image', url: COVER_URL }];
const TAKES_TOOL_IMAGES = { toolImages: true, reads: { image: true, pdf: true } };

function answer(message: ChatResponse['message']): ChatResponse {
  return { message, finishReason: message.toolCalls ? 'toolCalls' : 'stop', model: 'claude-sonnet-5-5' };
}

// A wallet that calls the cover tool, then answers, on a connection that says `link`.
function coverWallet(link: Partial<ConnectedState> = TAKES_TOOL_IMAGES) {
  const replies = [answer({ role: 'assistant', content: '', toolCalls: [COVER_CALL] }),
    answer({ role: 'assistant', content: 'An orange desert' })];
  const requests: ChatRequest[] = [];
  const session: ProviderSession = {
    providerId: 'aiwallet',
    model: '',
    chat: async (request) => {
      requests.push(request);
      request.onStart?.({ providerName: 'Claude', model: 'claude-sonnet-5-5' });
      return replies.shift()!;
    },
  };
  const connected: ConnectedState = { status: 'connected', providerName: 'Claude', session, ...link };
  return { requests, fetch: createWalletFetch(async () => connected) };
}

const lastMessage = (requests: ChatRequest[]) => requests.at(-1)?.messages.at(-1);
const coverMessage = (content: unknown) => ({ role: 'tool', toolCallId: 'call_1', name: 'cover', content });

const COVER_TURNS = [
  { role: 'user' as const, content: 'Show me the cover of Dune' },
  { role: 'assistant' as const, content: [{ type: 'tool_use' as const, id: 'call_1', name: 'cover', input: {} }] },
];

test('the Anthropic SDK\'s tool_result with an image reaches the model as text and image', async () => {
  const wallet = coverWallet();
  const client = new Anthropic({ apiKey: 'aiwallet', fetch: wallet.fetch, maxRetries: 0 });
  await client.messages.create({ model: 'x', max_tokens: 100, messages: [...COVER_TURNS, { role: 'user', content: [{
    type: 'tool_result', tool_use_id: 'call_1', content: [
      { type: 'text', text: 'The cover of Dune' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } },
    ],
  }] }] });
  assert.deepEqual(lastMessage(wallet.requests), coverMessage(COVER_PARTS));
});

test('an older wallet refuses the Anthropic SDK\'s tool image with a 400 that names it', async () => {
  const wallet = coverWallet({ reads: { image: true, pdf: true } });
  const client = new Anthropic({ apiKey: 'aiwallet', fetch: wallet.fetch, maxRetries: 0 });
  const source = { type: 'base64' as const, media_type: 'image/png' as const, data: PNG };
  const image = { type: 'image' as const, source };
  await assert.rejects(client.messages.create({ model: 'x', max_tokens: 100, messages: [...COVER_TURNS, {
    role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_1', content: [image] }],
  }] }), (error) => error instanceof Anthropic.BadRequestError
    && /Claude cannot take the images inside these tool results/.test(error.message));
  assert.equal(wallet.requests.length, 0);
});

test('the OpenAI SDK\'s function_call_output with an input_image reaches the model as text and image', async () => {
  const wallet = coverWallet();
  const client = new OpenAI({ apiKey: 'aiwallet', fetch: wallet.fetch, maxRetries: 0 });
  await client.responses.create({ model: 'x', input: [
    { role: 'user', content: 'Show me the cover of Dune' },
    { type: 'function_call', call_id: 'call_1', name: 'cover', arguments: '{}' },
    { type: 'function_call_output', call_id: 'call_1', output: [
      { type: 'input_text', text: 'The cover of Dune' },
      { type: 'input_image', image_url: COVER_URL, detail: 'auto' },
    ] },
  ] });
  assert.deepEqual(lastMessage(wallet.requests), coverMessage(COVER_PARTS));
});

test('an OpenAI refusal of a tool image carries the code tool_images_unsupported', async () => {
  const wallet = coverWallet({ toolImages: true, reads: { image: false, pdf: false } });
  const client = new OpenAI({ apiKey: 'aiwallet', fetch: wallet.fetch, maxRetries: 0 });
  await assert.rejects(client.responses.create({ model: 'x', input: [
    { type: 'function_call', call_id: 'call_1', name: 'cover', arguments: '{}' },
    {
      type: 'function_call_output', call_id: 'call_1',
      output: [{ type: 'input_image', image_url: COVER_URL, detail: 'auto' }],
    },
  ] }), (error) => error instanceof OpenAI.BadRequestError && error.code === 'tool_images_unsupported');
});

test('Google Gen AI\'s functionResponse parts reach the model as the response and its image', async () => {
  const wallet = coverWallet();
  const client = new GoogleGenAI({ apiKey: 'aiwallet', httpOptions: { fetch: wallet.fetch } });
  await client.models.generateContent({ model: 'x', contents: [
    { role: 'user', parts: [{ text: 'Show me the cover of Dune' }] },
    { role: 'model', parts: [{ functionCall: { id: 'call_1', name: 'cover', args: {} } }] },
    { role: 'user', parts: [{ functionResponse: {
      id: 'call_1', name: 'cover', response: { title: 'Dune' },
      parts: [{ inlineData: { mimeType: 'image/png', data: PNG } }],
    } }] },
  ] });
  assert.deepEqual(lastMessage(wallet.requests), coverMessage([
    { type: 'text', text: '{"title":"Dune"}' }, { type: 'image', url: COVER_URL },
  ]));
});

// The cover tool as the Vercel AI SDK declares it: its result reaches the model as text and an image file.
const cover = tool({
  description: 'The cover of a book',
  inputSchema: jsonSchema<Record<string, never>>({ type: 'object', properties: {} }),
  execute: async () => PNG,
  toModelOutput: ({ output }) => ({
    type: 'content',
    value: [
      { type: 'text', text: 'The cover of Dune' },
      { type: 'file', mediaType: 'image/png', data: { type: 'data', data: output } },
    ],
  }),
});

async function vercelLoop(model: (fetch: typeof globalThis.fetch) => LanguageModel) {
  const wallet = coverWallet();
  const result = await generateText({
    model: model(wallet.fetch), prompt: 'Show me the cover of Dune', tools: { cover }, stopWhen: stepCountIs(2),
    maxRetries: 0,
  });
  assert.equal(result.text, 'An orange desert');
  return wallet.requests;
}

test('the Vercel AI SDK\'s toModelOutput media reaches the model through Anthropic, Responses and Gemini', async () => {
  const anthropic = await vercelLoop((fetch) => createAnthropic({ apiKey: 'aiwallet', fetch })('claude-anything'));
  assert.deepEqual(lastMessage(anthropic), coverMessage(COVER_PARTS));
  const openai = await vercelLoop((fetch) => createOpenAI({ apiKey: 'aiwallet', fetch })('gpt-5'));
  assert.deepEqual(lastMessage(openai), coverMessage(COVER_PARTS));
  const google = await vercelLoop((fetch) => createGoogleGenerativeAI({ apiKey: 'aiwallet', fetch })('gemini-3-pro'));
  assert.deepEqual(lastMessage(google), coverMessage([
    { type: 'text', text: '{"name":"cover","content":"The cover of Dune"}' }, { type: 'image', url: COVER_URL },
  ]));
});
