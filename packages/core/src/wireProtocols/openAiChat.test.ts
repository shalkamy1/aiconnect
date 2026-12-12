// Unit tests of the chat completions request as the wallet reads it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openAiChat } from './openAiChat.ts';

const URL_CHAT = new URL('https://api.openai.com/v1/chat/completions');
const TOOLS = ['search', 'reserve'].map((name) => ({ type: 'function', function: { name } }));

function readAllowed(allowedTools: Record<string, unknown>) {
  const body = {
    messages: [{ role: 'user', content: 'Find me a book' }],
    tools: TOOLS,
    tool_choice: { type: 'allowed_tools', allowed_tools: allowedTools },
  };
  return openAiChat.read(body, URL_CHAT).request;
}

test('allowed_tools offers the model only the functions it names', () => {
  const one = readAllowed({ mode: 'required', tools: [{ type: 'function', function: { name: 'reserve' } }] });
  assert.deepEqual(one.tools?.map((tool) => tool.name), ['reserve']);
  assert.deepEqual(one.options?.toolChoice, { name: 'reserve' });
});

test('an allowed_tools choice the wallet cannot honour is refused with a 400 that says why', () => {
  const search = { type: 'function', function: { name: 'search' } };
  const refusals: [Record<string, unknown>, string][] = [
    [{ mode: 'auto', tools: [{ type: 'function', function: { name: 'cancel' } }] },
      'The allowed tools name cancel, which the request does not declare'],
    [{ mode: 'required', tools: [search, { type: 'function', function: { name: 'cancel' } }] },
      'The allowed tools name cancel, which the request does not declare'],
    [{ mode: 'auto', tools: [{ type: 'custom', custom: { name: 'grammar' } }] },
      'AI Wallet does not take custom tools in allowed_tools'],
    [{ mode: 'auto', tools: [{ type: 'function', function: {} }] },
      'AI Wallet does not take a function without a name in allowed_tools'],
    [{ mode: 'auto', tools: [] }, 'AI Wallet does not take allowed_tools without a function'],
    [{ mode: 'none', tools: [search] }, 'AI Wallet does not take the none mode of allowed_tools'],
    [{ tools: [search] }, 'AI Wallet does not take the missing mode of allowed_tools'],
  ];
  for (const [allowedTools, message] of refusals) {
    assert.throws(() => readAllowed(allowedTools), { status: 400, message }, JSON.stringify(allowedTools));
  }
});

test('a tool message holding an image is refused with a 400, as OpenAI refuses it too', () => {
  const call = { id: 'call_1', type: 'function', function: { name: 'search', arguments: '{}' } };
  const messages = [
    { role: 'user', content: 'Show me the cover' },
    { role: 'assistant', content: null, tool_calls: [call] },
    {
      role: 'tool',
      tool_call_id: 'call_1',
      content: [
        { type: 'text', text: 'The cover' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBO' } },
      ],
    },
  ];
  assert.throws(() => openAiChat.read({ messages, tools: TOOLS }, URL_CHAT), {
    status: 400, message: 'AI Wallet does not take images inside a chat completions tool message, which holds text '
      + 'only; send them in a user message after the tool messages',
  });
  const text = { ...messages[2], content: [{ type: 'text', text: 'The cover' }] };
  const read = openAiChat.read({ messages: [...messages.slice(0, 2), text], tools: TOOLS }, URL_CHAT).request;
  assert.deepEqual(read.messages[2], { role: 'tool', toolCallId: 'call_1', name: 'search', content: 'The cover' });
});

test('a tool message\'s text parts reach the model a part to a line, so `42` and `17` do not read as `4217`', () => {
  const call = { id: 'call_1', type: 'function', function: { name: 'search', arguments: '{}' } };
  const messages = [
    { role: 'user', content: 'How many orders?' },
    { role: 'assistant', content: null, tool_calls: [call] },
    {
      role: 'tool',
      tool_call_id: 'call_1',
      content: [{ type: 'text', text: 'open orders: 42' }, { type: 'text', text: 'closed orders: 17' }],
    },
  ];
  const read = openAiChat.read({ messages, tools: TOOLS }, URL_CHAT).request;
  assert.deepEqual(read.messages[2], {
    role: 'tool', toolCallId: 'call_1', name: 'search', content: 'open orders: 42\nclosed orders: 17',
  });
});
