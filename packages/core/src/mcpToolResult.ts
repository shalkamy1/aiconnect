// What the model reads of an MCP tool result. Every block of the result reaches the model and none is dropped. A
// result of text blocks alone reads as their text, as the tool wrote it. When the model reads images in tool results,
// a result with images reads as parts, one per block: a text block as its text, an image block as the image, and
// any other block, and the structured content when no text block already holds it, as its JSON. Any other result
// reads as one JSON document holding each block, plus the structured content when no text block already holds it.
// The answer guard reads the addresses of a result in JSON as the tool's own (see `toolFields` in answerLinks.ts),
// so the address of a resource or of a resource link is a link the answer may give. The model receives no sound and
// no binary resource: the document says what each one is, and its base64 stays out of the text, so neither the
// model nor the guard reads it.

import type { CallToolResult, ContentBlock, EmbeddedResource } from '@modelcontextprotocol/client';
import { dataUrl } from './chatContent.ts';
import { decodedSize, NOT_INCLUDED, textValue } from './toolResults.ts';
import type { ToolResultPart } from './types.ts';

type ResultContent = Pick<CallToolResult, 'content' | 'structuredContent'>;

function resourceValue({ resource }: EmbeddedResource): Record<string, unknown> {
  const { uri, mimeType } = resource;
  if ('text' in resource) {
    return { type: 'resource', uri, mimeType, text: textValue(resource.text) };
  }
  return { type: 'resource', uri, mimeType, size: decodedSize(resource.blob), data: NOT_INCLUDED };
}

// One block as the model reads it. Fields a block leaves out are left out of the document by `JSON.stringify`.
function blockValue(block: ContentBlock): unknown {
  switch (block.type) {
    case 'text':
      return textValue(block.text);
    case 'image':
    case 'audio':
      return { type: block.type, mimeType: block.mimeType, size: decodedSize(block.data), data: NOT_INCLUDED };
    case 'resource_link': {
      const { name, title, uri, description, mimeType, size } = block;
      return { type: 'resource_link', name, title, uri, description, mimeType, size };
    }
    case 'resource':
      return resourceValue(block);
    default:
      // A type of a later revision of the protocol, whose fields this client does not know.
      return { type: (block as { type: string }).type, data: NOT_INCLUDED };
  }
}

// Whether a text block holds the structured content as JSON, as the specification asks a tool to add.
function mirrors(block: ContentBlock, structured: unknown): boolean {
  if (block.type !== 'text') {
    return false;
  }
  try {
    return JSON.stringify(JSON.parse(block.text)) === JSON.stringify(structured);
  } catch {
    return false;
  }
}

// The structured content the model still needs: none when a text block already holds it.
function unmirrored({ content = [], structuredContent }: ResultContent): unknown {
  return structuredContent === undefined || content.some((block) => mirrors(block, structuredContent))
    ? undefined
    : structuredContent;
}

export function toolResultText(result: ResultContent): string {
  const { content = [] } = result;
  const structured = unmirrored(result);
  if (structured === undefined && content.every((block) => block.type === 'text')) {
    return content.map((block) => block.text).join('\n');
  }
  if (content.length === 0) {
    return JSON.stringify(structured);
  }
  return JSON.stringify({ content: content.map(blockValue), structuredContent: structured });
}

// The media type of an image a model can receive: one type and subtype, such as `image/png`. The protocol takes any
// string, and a type with a comma, a parameter or no subtype would make a `data:` URL the conversation cannot read.
const IMAGE_TYPE = /^image\/[a-z0-9.+-]+$/i;

function blockPart(block: ContentBlock): ToolResultPart {
  if (block.type === 'text') {
    return { type: 'text', text: block.text };
  }
  if (block.type === 'image' && IMAGE_TYPE.test(block.mimeType)) {
    return { type: 'image', url: dataUrl({ mediaType: block.mimeType, data: block.data }) };
  }
  return { type: 'text', text: JSON.stringify(blockValue(block)) };
}

// The result as the model reads it: with `images`, a result holding an image reads as parts, and any other result
// as its text. An image block whose media type names no image reads as its JSON, with its data left out.
export function toolResultContent(result: ResultContent, images: boolean): string | ToolResultPart[] {
  const { content = [] } = result;
  if (!images || !content.some((block) => block.type === 'image')) {
    return toolResultText(result);
  }
  const structured = unmirrored(result);
  const parts = content.map(blockPart);
  return structured === undefined
    ? parts
    : [...parts, { type: 'text', text: JSON.stringify({ structuredContent: structured }) }];
}
