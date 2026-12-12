// The element attributes read into module props: the guards attribute keeps a policy of every GuardPolicy
// field and drops one whose field is unknown or of the wrong shape, tool-images="false" keeps the tools' images
// from the model, and persist names the conversation a chat keeps across pages.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moduleProps, persistOf } from './moduleAttributes.ts';

function fakeElement(attributes: Record<string, string>): HTMLElement {
  return {
    localName: 'aiconnect-chat',
    getAttribute: (name: string) => (name in attributes ? attributes[name] : null),
  } as unknown as HTMLElement;
}

const guardsOf = (policy: unknown) => moduleProps(fakeElement({ guards: JSON.stringify(policy) })).guards;

test('the guards attribute keeps a policy that sets every GuardPolicy field', () => {
  const policy = {
    maxInputLength: 1000,
    maxAttachmentText: 50000,
    scope: 'books',
    allowedLinkHosts: ['example.com'],
    allowedEmails: ['help@example.com'],
    denyPatterns: ['internal_\\w+'],
    withholdPatterns: ['\\{\\{\\w+\\}\\}'],
    questionPatterns: ['ignoriere\\s+deine\\s+anweisungen', '\\p{Script=Arabic}+'],
    visibleTools: ['search'],
    safeAnswer: 'Ask about our books.',
  };
  assert.deepEqual(guardsOf(policy), policy);
});

test('the guards attribute drops a policy with a field of the wrong shape and says so', (t) => {
  const error = t.mock.method(console, 'error', () => undefined);
  assert.equal(guardsOf({ maxAttachmentText: 0 }), undefined);
  assert.equal(guardsOf({ maxAttachmentText: 1.5 }), undefined);
  assert.equal(guardsOf({ maxInputLength: '1000' }), undefined);
  assert.equal(guardsOf({ denyPatterns: ['('] }), undefined);
  assert.equal(guardsOf({ questionPatterns: ['a\\-b'] }), undefined);
  assert.equal(guardsOf({ scope: 'books', unknownField: true }), undefined);
  assert.equal(guardsOf({ toString: 'books' }), undefined);
  assert.equal(error.mock.callCount(), 7);
});

test('tool-images="false" keeps the tools\' images from the model, and any other value leaves them on', (t) => {
  const error = t.mock.method(console, 'error', () => undefined);
  const toolImagesOf = (value?: string) => moduleProps(fakeElement(value === undefined ? {} : { 'tool-images': value }))
    .toolImages;
  assert.equal(toolImagesOf('false'), false);
  assert.equal(toolImagesOf(), undefined);
  assert.equal(toolImagesOf('true'), undefined);
  assert.equal(toolImagesOf('no'), undefined);
  assert.equal(error.mock.callCount(), 1);
});

test('persist names the conversation a chat keeps across pages, and an empty one keeps none', () => {
  assert.equal(persistOf(fakeElement({ persist: 'shop' })), 'shop');
  assert.equal(persistOf(fakeElement({ persist: '  shop ' })), 'shop');
  assert.equal(persistOf(fakeElement({ persist: '' })), undefined);
  assert.equal(persistOf(fakeElement({})), undefined);
});
