import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LOCAL_CONNECT_SOURCES, LOCAL_PORTS } from './localPorts.ts';

// Read line by line, since a Windows checkout ends the README's lines with CRLF.
const README_LINES = readFileSync(new URL('../../../../README.md', import.meta.url), 'utf8').split(/\r?\n/);

test('the app listens on the ten ports from 47760 to 47769, tried in that order', () => {
  assert.deepEqual(LOCAL_PORTS, [47760, 47761, 47762, 47763, 47764, 47765, 47766, 47767, 47768, 47769]);
});

test('each port has its own connect-src source on the loopback address, with no path and no wildcard', () => {
  assert.deepEqual(LOCAL_CONNECT_SOURCES, LOCAL_PORTS.map((port) => `ws://127.0.0.1:${port}`));
  assert.equal(LOCAL_CONNECT_SOURCES.some((source) => source.includes('*')), false);
});

test('a site cannot change the ports or the sources the SDK hands out', () => {
  assert.equal(Object.isFrozen(LOCAL_PORTS), true);
  assert.equal(Object.isFrozen(LOCAL_CONNECT_SOURCES), true);
});

test('the README lists the sources as the local-sources command prints them', () => {
  assert.ok(README_LINES.includes(LOCAL_CONNECT_SOURCES.join(' ')), 'The README must list every source');
});
