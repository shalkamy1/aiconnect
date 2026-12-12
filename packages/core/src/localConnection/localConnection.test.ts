import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WalletRequestError } from '../walletProvider.ts';
import type { ChatEvent } from '../walletProvider.ts';
import {
  createPageKeys, deriveFrameKey, fromBase64url, openFrame, sealFrame, toBase64url,
} from './frameCipher.ts';
import { LOCAL_PORTS } from './localPorts.ts';
import { LocalConnection, localConnection } from './localConnection.ts';
import { SESSION_LIFETIME_MS } from './localSession.ts';

const PAGE = 'https://shop.example/books?q=sea&lang=fr#top';
const INTENT = /^intent:\/\/tensorpass\.app\/open\?url=([^&]+)&session=([\w-]+)&key=([\w-]+)#Intent;scheme=https;package=app\.tensorpass\.aiwallet;end$/;

type PortPlay = 'refuse' | 'greet' | 'wrongVersion';

// A socket the test plays the app's side of: it opens, greets or refuses, and records what the page sends.
class PlayedSocket extends EventTarget {
  readonly url: string;
  readonly sent: string[] = [];
  closed = false;
  private readonly waiters: (() => void)[] = [];

  constructor(url: string) {
    super();
    this.url = url;
  }

  send(text: string): void {
    this.sent.push(text);
    this.waiters.splice(0).forEach((wake) => wake());
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      this.dispatchEvent(new Event('close'));
    }
  }

  deliver(data: string): void {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }

  sentCount(count: number): Promise<void> {
    return this.sent.length >= count ? Promise.resolve() : new Promise((wake) => this.waiters.push(wake))
      .then(() => this.sentCount(count));
  }
}

// The app's side: its key pair, the session it read from the intent address, and its sockets by port.
class PlayedApp {
  readonly sockets: PlayedSocket[] = [];
  plays: Partial<Record<number, PortPlay>> = { [LOCAL_PORTS[0]]: 'greet' };
  private keys = createPageKeys();
  private key: Promise<CryptoKey> | null = null;
  private sentSeq = 0;
  private readSeq = 0;

  handedOver(address: string): void {
    const [, , session, pageKey] = INTENT.exec(address) ?? [];
    this.key = this.keys.then(({ keys }) => deriveFrameKey(
      keys.privateKey, fromBase64url(pageKey), fromBase64url(session),
    ));
  }

  openSocket = (url: string): WebSocket => {
    const socket = new PlayedSocket(url);
    this.sockets.push(socket);
    const play = this.plays[Number(new URL(url).port)] ?? 'refuse';
    setTimeout(() => void this.play(socket, play), 0);
    return socket as unknown as WebSocket;
  };

  get socket(): PlayedSocket {
    return this.sockets[this.sockets.length - 1];
  }

  /** The message of the page's next frame, checked to follow the last one. */
  async read(): Promise<unknown> {
    await this.socket.sentCount(this.readSeq + 1);
    const frame = await openFrame(await this.key!, this.socket.sent[this.readSeq]);
    assert.equal(frame.seq, ++this.readSeq);
    return frame.message;
  }

  async reply(message: unknown, seq = ++this.sentSeq): Promise<void> {
    this.socket.deliver(await sealFrame(await this.key!, { seq, message }));
  }

  private async play(socket: PlayedSocket, play: PortPlay): Promise<void> {
    if (play === 'refuse') {
      socket.dispatchEvent(new Event('error'));
      socket.close();
      return;
    }
    this.sentSeq = 0;
    this.readSeq = 0;
    socket.dispatchEvent(new Event('open'));
    const point = toBase64url((await this.keys).keys.publicKey);
    socket.deliver(JSON.stringify({ type: 'hello', key: point, version: play === 'greet' ? 1 : 2 }));
  }
}

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, value),
  };
}

function setup(now = () => 1_000) {
  const app = new PlayedApp();
  const storage = memoryStorage();
  const connection = new LocalConnection({ storage, openSocket: app.openSocket, now });
  return { app, storage, connection };
}

async function handedOver(now?: () => number) {
  const context = setup(now);
  context.app.handedOver(await context.connection.handOver(PAGE));
  return context;
}

test('Use TensorPass makes the tab\'s session and the intent address of the app, with no fallback', async () => {
  const { connection, storage } = setup();
  const address = await connection.handOver(PAGE);
  const [, url, session, key] = INTENT.exec(address) ?? [];
  assert.equal(decodeURIComponent(url), PAGE);
  assert.equal(fromBase64url(session).length, 16);
  assert.equal(fromBase64url(key).length, 65);
  assert.doesNotMatch(address, /fallback/i);
  const stored = JSON.parse(storage.getItem('tensorpass.localConnection')!);
  assert.deepEqual([stored.id, stored.key, stored.jwk.crv], [session, key, 'P-256']);
});

test('a tab without a session opens no socket', async () => {
  const { app, connection } = setup();
  assert.equal(await connection.connect(), null);
  assert.equal(app.sockets.length, 0);
});

test('the page tries the ports in order and keeps the first app that greets it with version 1', async () => {
  const { app, connection, storage } = await handedOver();
  app.plays = { [LOCAL_PORTS[0]]: 'refuse', [LOCAL_PORTS[1]]: 'wrongVersion', [LOCAL_PORTS[2]]: 'greet' };
  const wallet = await connection.connect();
  assert.equal(wallet?.host, 'local');
  assert.equal(wallet?.isAIWallet, true);
  const session = JSON.parse(storage.getItem('tensorpass.localConnection')!).id;
  assert.deepEqual(app.sockets.map((socket) => socket.url), LOCAL_PORTS.slice(0, 3)
    .map((port) => `ws://127.0.0.1:${port}/tensorpass?session=${session}`));
  assert.equal(app.sockets[1].closed, true);
});

test('a request and a streamed chat travel in sealed frames numbered from 1', async () => {
  const { app, connection } = await handedOver();
  const wallet = (await connection.connect())!;
  const status = wallet.request('status');
  const { request } = await app.read() as { request: { id: string; method: string } };
  assert.equal(request.method, 'status');
  await app.reply({ event: { id: request.id, kind: 'result', result: { connected: true, providerName: 'Claude' } } });
  assert.deepEqual(await status, { connected: true, providerName: 'Claude' });

  const events: ChatEvent[] = [];
  const params = { messages: [{ role: 'user', content: 'A book about the sea?' }] };
  const chat = wallet.request('chat', params, (event) => events.push(event));
  const asked = (await app.read() as { request: { id: string; params: unknown } }).request;
  assert.deepEqual(asked.params, params);
  await app.reply({ event: { id: asked.id, kind: 'start', providerName: 'Claude', model: 'sonnet' } });
  await app.reply({ event: { id: asked.id, kind: 'text', delta: 'The Old Man ' } });
  await app.reply({ event: { id: asked.id, kind: 'text', delta: 'and the Sea' } });
  await app.reply({ event: { id: asked.id, kind: 'result', result: { text: 'The Old Man and the Sea' } } });
  assert.deepEqual(await chat, { text: 'The Old Man and the Sea' });
  assert.deepEqual(events.map((event) => event.kind === 'text' ? event.delta : event.kind),
    ['start', 'The Old Man ', 'and the Sea']);
});

test('an error answer keeps its status, reason and code, and a link notice reaches the listeners', async () => {
  const { app, connection } = await handedOver();
  const wallet = (await connection.connect())!;
  const linked = new Promise((resolve) => wallet.onLink(resolve));
  assert.deepEqual(await app.read(), { listening: true });
  const connect = wallet.request('connect');
  const { request } = await app.read() as { request: { id: string } };
  await app.reply({ event: { id: request.id, kind: 'error', message: 'Declined', status: 403, reason: 'declined' } });
  await assert.rejects(connect, (error: WalletRequestError) => error.status === 403 && error.reason === 'declined');
  const chat = wallet.request('chat', { messages: [] });
  const { request: asked } = await app.read() as { request: { id: string } };
  const inactive = { message: 'Your TensorPass plan is not active.', status: 402, code: 'plan_inactive' };
  await app.reply({ event: { id: asked.id, kind: 'error', ...inactive } });
  await assert.rejects(chat, (error: WalletRequestError) => error.status === 402 && error.code === 'plan_inactive');
  await app.reply({ notice: { kind: 'link', link: { connected: true, providerName: 'Gemini' } } });
  assert.deepEqual(await linked, { connected: true, providerName: 'Gemini' });
});

test('an aborted request sends its cancel, and a dictation sends its frames and its end', async () => {
  const { app, connection } = await handedOver();
  const wallet = (await connection.connect())!;
  const controller = new AbortController();
  const chat = wallet.request('chat', { messages: [] }, undefined, controller.signal);
  const { request } = await app.read() as { request: { id: string } };
  controller.abort(new Error('stopped'));
  await assert.rejects(chat, /stopped/);
  assert.deepEqual(await app.read(), { cancel: request.id });

  const session = wallet.dictate!({ language: 'fr-FR' }, () => undefined);
  const dictation = (await app.read() as { request: { id: string; method: string } }).request;
  assert.equal(dictation.method, 'dictate');
  session.sendFrame(Int16Array.from([1, -1]));
  assert.deepEqual(await app.read(), { frame: dictation.id, pcm: 'AQD//w==' });
  const transcript = session.finish();
  assert.deepEqual(await app.read(), { finish: dictation.id });
  await app.reply({ event: { id: dictation.id, kind: 'result', result: { text: 'bonjour' } } });
  assert.equal(await transcript, 'bonjour');
});

test('a frame out of order closes the socket and ends the waiting request as a stopped wallet', async () => {
  const { app, connection } = await handedOver();
  const wallet = (await connection.connect())!;
  const status = wallet.request('status');
  const { request } = await app.read() as { request: { id: string } };
  await app.reply({ event: { id: request.id, kind: 'text', delta: 'x' } }, 2);
  await assert.rejects(status, (error: WalletRequestError) => error.status === 503 && error.reason === 'interrupted');
  assert.equal(app.socket.closed, true);
});

test('a tampered frame closes the socket', async () => {
  const { app, connection } = await handedOver();
  const wallet = (await connection.connect())!;
  const status = wallet.request('status');
  await app.read();
  app.socket.deliver('AAECAwQFBgcICQoLFQBjZ-5416XiJKOJ1OXn8X6da05cKrA1-ojiVbyeydQQjrFraL3SES0ybszz69mkVNpOskVf3j');
  await assert.rejects(status, WalletRequestError);
  assert.equal(app.socket.closed, true);
});

test('after a reload the page connects again with the session its tab kept', async () => {
  const { app, connection, storage } = await handedOver();
  await connection.connect();
  app.socket.close();
  const reloaded = new LocalConnection({ storage, openSocket: app.openSocket, now: () => 2_000 });
  const wallet = (await reloaded.connect())!;
  const status = wallet.request('status');
  const { request } = await app.read() as { request: { id: string } };
  await app.reply({ event: { id: request.id, kind: 'result', result: { connected: false } } });
  assert.deepEqual(await status, { connected: false });
  assert.equal(app.sockets.length, 2);
});

test('a session no app answered for 5 minutes is forgotten, and a younger one is kept', async () => {
  let now = 1_000;
  const { app, connection, storage } = await handedOver(() => now);
  app.plays = {};
  now += SESSION_LIFETIME_MS;
  assert.equal(await connection.connect(), null);
  assert.notEqual(storage.getItem('tensorpass.localConnection'), null);
  now += 1;
  assert.equal(await connection.connect(), null);
  assert.equal(storage.getItem('tensorpass.localConnection'), null);
});

test('the page connects when it becomes visible and announces the wallet as wallets announce themselves', async () => {
  const { app, connection } = await handedOver();
  app.plays = {};
  const page = Object.assign(new EventTarget(), {
    document: Object.assign(new EventTarget(), { visibilityState: 'hidden' }),
  });
  connection.watch(page as unknown as Window);
  // The scan watch starts on load finds no app yet.
  assert.equal(await connection.connect(), null);
  app.plays = { [LOCAL_PORTS[0]]: 'greet' };
  const announced = new Promise((resolve) => page.addEventListener('aiwallet:announce', (event) => {
    resolve((event as CustomEvent).detail);
  }));
  page.document.visibilityState = 'visible';
  page.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(await announced, connection.provider);
});

test('a tab Chrome froze drops its socket, opens none while frozen, and connects again once resumed', async () => {
  const { app, connection } = await handedOver();
  const page = Object.assign(new EventTarget(), {
    document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  });
  connection.watch(page as unknown as Window);
  await connection.connect();
  const first = app.socket;
  page.document.visibilityState = 'hidden';
  page.document.dispatchEvent(new Event('visibilitychange'));
  page.document.dispatchEvent(new Event('freeze'));
  assert.equal(first.closed, true);
  // Chrome gives the tab back visible before it resumes it, as Chrome 155 does on Android.
  page.document.visibilityState = 'visible';
  page.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(app.sockets.length, 1);
  const announced = new Promise((resolve) => page.addEventListener('aiwallet:announce', (event) => {
    resolve((event as CustomEvent).detail);
  }));
  page.document.dispatchEvent(new Event('resume'));
  assert.equal(await announced, connection.provider);
  assert.equal(app.sockets.length, 2);
  assert.equal(app.socket.closed, false);
});

test('a page whose browser blocks storage holds no connection', (t) => {
  // Chrome with the site's cookies blocked, and a sandboxed iframe, throw as the page reads its storage.
  const page = Object.assign(new EventTarget(), { crypto: globalThis.crypto, navigator: {} });
  Object.defineProperty(page, 'sessionStorage', {
    get: () => {
      throw new DOMException('Access is denied for this document.', 'SecurityError');
    },
  });
  Object.defineProperty(globalThis, 'window', { value: page, configurable: true, writable: true });
  t.after(() => delete (globalThis as Record<string, unknown>).window);
  assert.equal(localConnection(), null);
});
