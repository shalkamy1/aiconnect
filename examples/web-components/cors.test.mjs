// The answers of the example's MCP server to a browser on another origin: the preflight that names the
// headers the client sends, the 403 to an origin the server does not allow, and the page's own origin.

import assert from 'node:assert/strict';
import test from 'node:test';
import { corsHeaders, prepareMcp } from './cors.mjs';

const SITE = 'https://mysite.example';
const SERVER_HOST = 'tools.example';
// The headers @modelcontextprotocol/client 2.4.0 names in the preflight of its 2026-07-28 version probe.
const PROBE_HEADERS = 'content-type,mcp-method,mcp-protocol-version';

function requestOf(method, headers = {}) {
  return { method, headers: { host: SERVER_HOST, ...headers } };
}

function responseOf() {
  return {
    status: 0,
    headers: {},
    ended: false,
    writeHead(status, headers = {}) {
      this.status = status;
      Object.assign(this.headers, headers);
      return this;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
    end() {
      this.ended = true;
    },
  };
}

function preflight(origin, allowed) {
  const response = responseOf();
  const request = requestOf('OPTIONS', { origin, 'access-control-request-headers': PROBE_HEADERS });
  const done = prepareMcp(request, response, allowed);
  return { done, response };
}

test('a preflight from an allowed site is 204 and allows the headers it names, mcp-method among them', () => {
  const { done, response } = preflight(SITE, SITE);
  assert.equal(done, true);
  assert.equal(response.status, 204);
  assert.equal(response.ended, true);
  assert.equal(response.headers['Access-Control-Allow-Origin'], SITE);
  assert.equal(response.headers['Access-Control-Allow-Methods'], 'POST');
  assert.equal(response.headers['Access-Control-Allow-Headers'], PROBE_HEADERS);
  assert.equal(response.headers['Access-Control-Max-Age'], '600');
  assert.equal(response.headers['Access-Control-Expose-Headers'], 'mcp-session-id');
  assert.equal(response.headers.Vary, 'Origin');
});

test('a preflight or a POST from a site outside the list is answered 403, with no CORS header', () => {
  const { response } = preflight('https://other.example', SITE);
  assert.equal(response.status, 403);
  assert.equal(response.headers['Access-Control-Allow-Origin'], undefined);

  const post = responseOf();
  assert.equal(prepareMcp(requestOf('POST', { origin: 'https://other.example' }), post, SITE), true);
  assert.equal(post.status, 403);
  assert.equal(post.ended, true);
});

test('with no allow list another origin is refused, and the page on the server\'s own origin goes through', () => {
  assert.equal(preflight(SITE, '').response.status, 403);

  const own = responseOf();
  assert.equal(prepareMcp(requestOf('POST', { origin: `http://${SERVER_HOST}` }), own, ''), false);
  assert.deepEqual(own.headers, {});

  const proxied = responseOf();
  const request = requestOf('POST', { origin: 'https://preview.example', 'sec-fetch-site': 'same-origin' });
  assert.equal(prepareMcp(request, proxied, ''), false);
});

test('a request with no Origin, such as one from curl or another server, is left for the MCP transport', () => {
  const response = responseOf();
  assert.equal(prepareMcp(requestOf('POST'), response, ''), false);
  assert.equal(response.ended, false);
});

test('a comma separated allow list admits each named site', () => {
  const allowed = 'https://shop.example, https://mysite.example';
  assert.equal(corsHeaders({ origin: SITE, allowed })['Access-Control-Allow-Origin'], SITE);
  assert.deepEqual(corsHeaders({ origin: 'https://nope.example', allowed }), {});
});

test('a star is answered with a star, since no request to the server carries credentials', () => {
  const headers = corsHeaders({ origin: SITE, allowed: '*' });
  assert.equal(headers['Access-Control-Allow-Origin'], '*');
  assert.equal(headers.Vary, undefined);
});

test('an allowed POST is stamped with the CORS headers and left for the MCP transport', () => {
  const response = responseOf();
  assert.equal(prepareMcp(requestOf('POST', { origin: SITE }), response, SITE), false);
  assert.equal(response.ended, false);
  assert.equal(response.headers['Access-Control-Allow-Origin'], SITE);
});

test('a method other than POST or OPTIONS is refused with 405, and still names an allowed site', () => {
  const response = responseOf();
  prepareMcp(requestOf('GET', { origin: SITE }), response, SITE);
  assert.equal(response.status, 405);
  assert.equal(response.headers.Allow, 'POST, OPTIONS');
  assert.equal(response.headers['Access-Control-Allow-Origin'], SITE);
});
