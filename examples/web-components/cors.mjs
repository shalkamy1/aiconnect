// What a browser on another origin needs before it can call this MCP server, and the 403 the MCP specification
// asks of a server for a request whose Origin it does not allow. No request to this server carries credentials:
// McpToolSource sends none and the server sets no cookie, so an allow list of * is answered with *.

// A preflight's answer is kept 10 minutes, since every JSON POST of the client is preflighted.
const PREFLIGHT_MAX_AGE_SECONDS = '600';

// The client reads the session it is given from this header of the answer.
export const MCP_EXPOSE_HEADERS = 'mcp-session-id';

// `allowed` is ALLOWED_ORIGIN: one origin, a comma separated list, or * for any origin.
function allowList(allowed) {
  return (allowed ?? '').split(',').map((item) => item.trim()).filter(Boolean);
}

function hostOf(origin) {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

// The page this server serves calls /api/mcp from the server's own origin: the origin's host is the one the request
// names. A proxy in front of the server may name another host, so the browser's Sec-Fetch-Site counts as well.
function ownOrigin(request, origin) {
  const { host } = request.headers;
  return request.headers['sec-fetch-site'] === 'same-origin' || (typeof host === 'string' && hostOf(origin) === host);
}

export function originAllowed(origin, allowed) {
  const list = allowList(allowed);
  return list.includes('*') || list.includes(origin);
}

// The headers of the answer to a site on another origin. The preflight names the headers the client will send,
// and they are allowed as named: the 2026-07-28 revision adds mcp-method, and mcp-name and an Mcp-Param header
// per argument the tool marks, so a fixed list would block the client's first request.
export function corsHeaders({ origin, allowed, requestedHeaders }) {
  if (!origin || !originAllowed(origin, allowed)) {
    return {};
  }
  const anyOrigin = allowList(allowed).includes('*');
  return {
    'Access-Control-Allow-Origin': anyOrigin ? '*' : origin,
    ...(anyOrigin ? {} : { Vary: 'Origin' }),
    'Access-Control-Allow-Methods': 'POST',
    ...(requestedHeaders ? { 'Access-Control-Allow-Headers': requestedHeaders } : {}),
    'Access-Control-Max-Age': PREFLIGHT_MAX_AGE_SECONDS,
    'Access-Control-Expose-Headers': MCP_EXPOSE_HEADERS,
  };
}

// Answers 403 to an origin that is neither the server's own nor allowed, a preflight with 204, and a method this
// server does not take with 405. It stamps a POST with the CORS headers before the MCP transport writes the body.
// Returns true when the response is already finished.
export function prepareMcp(request, response, allowed) {
  const origin = typeof request.headers.origin === 'string' ? request.headers.origin : undefined;
  if (origin && !ownOrigin(request, origin) && !originAllowed(origin, allowed)) {
    response.writeHead(403).end();
    return true;
  }
  const requestedHeaders = request.headers['access-control-request-headers'];
  const headers = corsHeaders({ origin, allowed, requestedHeaders });
  if (request.method === 'OPTIONS') {
    response.writeHead(204, headers).end();
    return true;
  }
  if (request.method !== 'POST') {
    response.writeHead(405, { Allow: 'POST, OPTIONS', ...headers }).end();
    return true;
  }
  for (const [name, value] of Object.entries(headers)) {
    response.setHeader(name, value);
  }
  return false;
}
