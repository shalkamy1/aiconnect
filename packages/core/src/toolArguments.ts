// The arguments of a tool call, read from the JSON text a model wrote for them. The wire protocols read it from
// the calls an app's AI SDK sends back, and the web accounts from the calls a provider streams. Both refuse a
// text that is not a JSON object, so no tool runs with arguments its model did not write.

// The characters of a refused text quoted in its error.
const QUOTED_LENGTH = 100;

// The start of a refused text, for its error. A cut between the two halves of a surrogate pair, as an emoji is
// written, would end the quote with half a character, so the cut moves back before it.
function quoted(raw: string): string {
  const end = Math.min(raw.length, QUOTED_LENGTH);
  const code = raw.charCodeAt(end - 1);
  const splitsPair = end < raw.length && code >= 0xd800 && code <= 0xdbff;
  return raw.slice(0, splitsPair ? end - 1 : end);
}

// An empty text names no argument. A tool takes its arguments by name, so JSON that parses as null, an array or
// a scalar names none either, and is refused like a text that is not JSON.
export function parseToolArguments(raw: string | undefined): Record<string, unknown> {
  if (!raw?.trim()) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new SyntaxError(`Tool call arguments are not JSON: ${quoted(raw)}`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TypeError(`Tool call arguments are not a JSON object: ${quoted(raw)}`);
  }
  return parsed as Record<string, unknown>;
}
