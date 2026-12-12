// Unit tests of the Gemini `generateContent` request as the wallet reads it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WalletRequestError } from '../walletProvider.ts';
import { geminiContents } from './geminiContents.ts';

const URL_GENERATE = new URL('https://generativelanguage.googleapis.com/v1beta/models/gemini:generateContent');
const QUESTION = [{ role: 'user', parts: [{ text: 'Find me a book' }] }];

test('a nullable enum keeps null among its values, so the null its type allows passes', () => {
  const { request } = geminiContents.read({
    contents: QUESTION,
    tools: [{ functionDeclarations: [{
      name: 'search',
      parameters: {
        type: 'OBJECT',
        properties: {
          size: { type: 'STRING', nullable: true, enum: ['S', 'M'] },
          genre: { type: 'STRING', enum: ['novel', 'poetry'] },
        },
      },
    }] }],
  }, URL_GENERATE);
  const properties = request.tools?.[0].inputSchema.properties as Record<string, unknown>;
  assert.deepEqual(properties.size, { type: ['string', 'null'], enum: ['S', 'M', null] });
  assert.deepEqual(properties.genre, { type: 'string', enum: ['novel', 'poetry'] });
});

test('the int64 bounds Google\'s Gen AI SDK writes as strings become the integers JSON Schema takes', () => {
  const { request } = geminiContents.read({
    contents: QUESTION,
    tools: [{ functionDeclarations: [{
      name: 'search',
      parameters: {
        type: 'OBJECT',
        minProperties: '1',
        maxProperties: '2',
        properties: {
          moods: { type: 'ARRAY', items: { type: 'STRING', minLength: '3' }, minItems: '1', maxItems: '3' },
          title: { type: 'STRING', minLength: '2', maxLength: '80' },
          pages: { type: 'INTEGER', minimum: 1 },
        },
      },
    }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: { type: 'ARRAY', items: { type: 'STRING' }, maxItems: '5' },
    },
  }, URL_GENERATE);
  const schema = request.tools?.[0].inputSchema as Record<string, unknown>;
  assert.equal(schema.minProperties, 1);
  assert.equal(schema.maxProperties, 2);
  const properties = schema.properties as Record<string, unknown>;
  assert.deepEqual(properties.moods, {
    type: 'array', items: { type: 'string', minLength: 3 }, minItems: 1, maxItems: 3,
  });
  assert.deepEqual(properties.title, { type: 'string', minLength: 2, maxLength: 80 });
  assert.deepEqual(properties.pages, { type: 'integer', minimum: 1 });
  const format = request.options?.responseFormat;
  assert.deepEqual(format?.schema, { type: 'array', items: { type: 'string' }, maxItems: 5 });
});

test('allowedFunctionNames offers the model only the functions it names', () => {
  const tools = [{ functionDeclarations: [{ name: 'search' }, { name: 'reserve' }, { name: 'cancel' }] }];
  const read = (functionCallingConfig: Record<string, unknown>) => geminiContents.read(
    { contents: QUESTION, tools, toolConfig: { functionCallingConfig } },
    URL_GENERATE,
  ).request;

  const several = read({ mode: 'ANY', allowedFunctionNames: ['search', 'reserve'] });
  assert.deepEqual(several.tools?.map((tool) => tool.name), ['search', 'reserve']);
  assert.equal(several.options?.toolChoice, 'required');

  const one = read({ mode: 'ANY', allowedFunctionNames: ['cancel'] });
  assert.deepEqual(one.tools?.map((tool) => tool.name), ['cancel']);
  assert.deepEqual(one.options?.toolChoice, { name: 'cancel' });

  const all = read({ mode: 'AUTO' });
  assert.deepEqual(all.tools?.map((tool) => tool.name), ['search', 'reserve', 'cancel']);
});

test('an allowed function name the request does not declare is refused with a 400 that names it', () => {
  const tools = [{ functionDeclarations: [{ name: 'search' }] }];
  for (const mode of ['ANY', 'AUTO']) {
    const toolConfig = { functionCallingConfig: { mode, allowedFunctionNames: ['reserve'] } };
    assert.throws(() => geminiContents.read({ contents: QUESTION, tools, toolConfig }, URL_GENERATE), {
      status: 400, message: 'The allowed tools name reserve, which the request does not declare',
    });
  }
});

test('a function response carries the images of its parts after its response, and refuses a file there', () => {
  const contents = [
    ...QUESTION,
    { role: 'model', parts: [{ functionCall: { id: 'c1', name: 'cover', args: {} } }] },
    { role: 'user', parts: [{ functionResponse: { id: 'c1', name: 'cover', response: { title: 'Dune' } } }] },
  ];
  const tools = [{ functionDeclarations: [{ name: 'cover' }] }];
  const answered = geminiContents.read({ contents, tools }, URL_GENERATE).request;
  assert.deepEqual(answered.messages.at(-1), {
    role: 'tool', toolCallId: 'c1', name: 'cover', content: '{"title":"Dune"}',
  });
  const responseWith = (parts: unknown[]) => ({
    role: 'user', parts: [{ functionResponse: { id: 'c1', name: 'cover', response: {}, parts } }],
  });
  contents[2] = responseWith([{ inlineData: { mimeType: 'image/png', data: 'iVBO', displayName: 'cover.png' } }]);
  assert.deepEqual(geminiContents.read({ contents, tools }, URL_GENERATE).request.messages.at(-1), {
    role: 'tool', toolCallId: 'c1', name: 'cover',
    content: [{ type: 'text', text: '{}' }, { type: 'image', url: 'data:image/png;base64,iVBO' }],
  });
  contents[2] = responseWith([{ inlineData: { mimeType: 'application/pdf', data: 'JVBERi0' } }]);
  assert.throws(() => geminiContents.read({ contents, tools }, URL_GENERATE), {
    status: 400, message: 'AI Wallet does not take files inside tool results',
  });
});

test('an error has Google\'s shape and status, and a stream reports it as an event of the same shape', () => {
  const error = new WalletRequestError('Overloaded', 503);
  const shape = { error: { code: 503, message: 'Overloaded', status: 'UNAVAILABLE' } };
  assert.deepEqual(geminiContents.error(error), shape);
  assert.deepEqual(geminiContents.streamError?.(error), { data: shape });
  const unknown = new WalletRequestError('The answer stopped', 502);
  assert.deepEqual(geminiContents.streamError?.(unknown), {
    data: { error: { code: 502, message: 'The answer stopped', status: 'INTERNAL' } },
  });
});
