// Where the page finds the TensorPass app on an Android phone, with no browser code, so a site's Node config
// (next.config.ts, a .mjs module, a server middleware) imports it from `@tensorpass/aiconnect/local-connection`
// to build its Content-Security-Policy. The app listens on the phone's loopback, on the first free port of
// LOCAL_PORTS, and Use TensorPass opens a WebSocket to each port in turn.

const LOCAL_HOST = '127.0.0.1';
const FIRST_LOCAL_PORT = 47760;
const LOCAL_PORT_COUNT = 10;

/**
 * The loopback ports 47760 to 47769 the TensorPass app listens on, in the order Use TensorPass tries them on an
 * Android phone.
 */
export const LOCAL_PORTS: readonly number[] = Object.freeze(
  Array.from({ length: LOCAL_PORT_COUNT }, (_, index) => FIRST_LOCAL_PORT + index),
);

/**
 * The sources `ws://127.0.0.1:47760` to `ws://127.0.0.1:47769` a site adds to its Content-Security-Policy
 * `connect-src`, so Use TensorPass reaches the app on an Android phone. Each port has a source of its own, since
 * `ws://127.0.0.1:*` would let the page reach every service on the phone's loopback. A policy joins them with
 * spaces, as in `connect-src 'self' ${LOCAL_CONNECT_SOURCES.join(' ')}`. The command
 * `npx @tensorpass/aiconnect local-sources` prints the same line for a policy written in a server's config file.
 */
export const LOCAL_CONNECT_SOURCES: readonly string[] = Object.freeze(
  LOCAL_PORTS.map((port) => `ws://${LOCAL_HOST}:${port}`),
);
