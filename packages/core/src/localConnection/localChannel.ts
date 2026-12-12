// One socket between the page and the TensorPass app on the phone's loopback. The app's first frame is its
// hello in clear JSON, `{ "type": "hello", "key": <its public key>, "version": 1 }`; both sides then derive the
// frame key, and every later frame is sealed (frameCipher.ts). Each side numbers its frames from 1, and the
// page closes the socket on a frame that fails to open or whose number is not one more than the last.
// Sealing and opening are asynchronous, so the channel chains them: frames leave and arrive in their order.
// The page tries the ports of LOCAL_PORTS (localPorts.ts) one at a time and keeps the first whose app greets it.

import { deriveFrameKey, openFrame, publicPointOf, sealFrame } from './frameCipher.ts';
import { LOCAL_CONNECT_SOURCES } from './localPorts.ts';
import type { LocalSession } from './localSession.ts';

// How long an open socket may stay silent before its hello. Opening itself has no limit of its own: the first
// time, Chrome holds it while it asks the visitor whether the site may reach apps on this device.
const HELLO_WAIT_MS = 5_000;
const PROTOCOL_VERSION = 1;

export type SocketFactory = (url: string) => WebSocket;

export interface ChannelEvents {
  onMessage(message: unknown): void;
  // Called once, when a channel that was ready closes for any reason.
  onClose(channel: LocalChannel): void;
}

function localSocketUrl(source: string, session: Pick<LocalSession, 'id'>): string {
  return `${source}/tensorpass?session=${session.id}`;
}

function appPointOf(text: unknown): Uint8Array<ArrayBuffer> | null {
  if (typeof text !== 'string') {
    return null;
  }
  try {
    const hello = JSON.parse(text) as { type?: unknown; key?: unknown; version?: unknown } | null;
    return hello?.type === 'hello' && hello.version === PROTOCOL_VERSION ? publicPointOf(hello.key) : null;
  } catch {
    return null;
  }
}

export class LocalChannel {
  // Resolves true once the app's hello is checked and the key derived, false when the socket ends before.
  readonly ready: Promise<boolean>;
  private readonly socket: WebSocket;
  private readonly session: LocalSession;
  private readonly events: ChannelEvents;
  private key: CryptoKey | null = null;
  private sent = 0;
  private received = 0;
  private sending: Promise<void> = Promise.resolve();
  private receiving: Promise<void> = Promise.resolve();
  private closed = false;
  private settleReady: (ready: boolean) => void = () => undefined;
  private helloTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(socket: WebSocket, session: LocalSession, events: ChannelEvents) {
    this.socket = socket;
    this.session = session;
    this.events = events;
    this.ready = new Promise((resolve) => {
      this.settleReady = resolve;
    });
    socket.addEventListener('open', () => {
      this.helloTimer = setTimeout(() => this.close(), HELLO_WAIT_MS);
    });
    socket.addEventListener('message', (event: MessageEvent) => {
      this.receiving = this.receiving.then(() => this.receive(event.data));
    });
    socket.addEventListener('close', () => this.close());
    socket.addEventListener('error', () => this.close());
  }

  /** Seals and sends a message of the window protocol, after every message sent before it. */
  send(message: unknown): void {
    const key = this.key;
    if (!key || this.closed) {
      return;
    }
    this.sending = this.sending.then(async () => {
      const text = await sealFrame(key, { seq: ++this.sent, message });
      if (!this.closed) {
        this.socket.send(text);
      }
    }).catch(() => this.close());
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    clearTimeout(this.helloTimer);
    this.socket.close();
    const wasReady = this.key !== null;
    this.settleReady(false);
    if (wasReady) {
      this.events.onClose(this);
    }
  }

  private async receive(data: unknown): Promise<void> {
    if (this.closed) {
      return;
    }
    if (!this.key) {
      await this.greet(data);
      return;
    }
    try {
      const frame = await openFrame(this.key, String(data));
      if (frame.seq !== this.received + 1) {
        throw new Error('A frame came out of order');
      }
      this.received = frame.seq;
      this.events.onMessage(frame.message);
    } catch {
      this.close();
    }
  }

  private async greet(data: unknown): Promise<void> {
    clearTimeout(this.helloTimer);
    const appPoint = appPointOf(data);
    try {
      if (!appPoint) {
        throw new Error('The first frame is not the app\'s hello');
      }
      this.key = await deriveFrameKey(this.session.privateKey, appPoint, this.session.idBytes);
      this.settleReady(!this.closed);
    } catch {
      this.close();
    }
  }
}

/** The channel of the first port whose app greets this session, or null when none does. */
export async function openChannel(
  session: LocalSession, events: ChannelEvents, openSocket: SocketFactory,
): Promise<LocalChannel | null> {
  for (const source of LOCAL_CONNECT_SOURCES) {
    let channel: LocalChannel;
    try {
      channel = new LocalChannel(openSocket(localSocketUrl(source, session)), session, events);
    } catch {
      continue;
    }
    if (await channel.ready) {
      return channel;
    }
  }
  return null;
}
