// The conversation as the wallet takes it in one request: 8 million characters at most, its attachments
// included (the wallet's SITE_LIMITS). Every question resends the conversation, so once it would pass that
// size, the attachments of the oldest questions give way to a note naming them, and the model reads that
// the visitor had attached them.

import type { ChatMessage, ContentPart, UserMessage } from '@tensorpass/aiconnect';

export const REQUEST_BUDGET = 7_500_000;

function messageSize(message: ChatMessage): number {
  return JSON.stringify(message).length;
}

function note(part: ContentPart): ContentPart {
  switch (part.type) {
    case 'image':
      return { type: 'text', text: '[An image the visitor attached earlier]' };
    case 'file':
      return { type: 'text', text: `[${part.name}, a file the visitor attached earlier]` };
    default:
      return part;
  }
}

// The visitor's message with each attached file in place of a note naming it.
export function withoutAttachments(message: UserMessage): UserMessage {
  return typeof message.content === 'string' ? message : { ...message, content: message.content.map(note) };
}

// The messages with the attachments of the oldest questions replaced by notes until the request fits. The
// last message, the question being asked, keeps its own. Each message is measured once and the request's size is
// kept as the sum, the brackets and commas included, so it is the length of the whole request in JSON: measured
// whole after each message, a long conversation with photos was read again for each of its messages, some
// hundreds of milliseconds on the page's thread at every question.
export function withinRequestBudget(messages: ChatMessage[], budget = REQUEST_BUDGET): ChatMessage[] {
  const sizes = messages.map(messageSize);
  let size = sizes.reduce((sum, each) => sum + each, 0) + Math.max(messages.length - 1, 0) + 2;
  let fitted = messages;
  for (let index = 0; index < fitted.length - 1 && size > budget; index += 1) {
    const message = fitted[index];
    if (message.role === 'user' && typeof message.content !== 'string') {
      const noted = withoutAttachments(message);
      size += messageSize(noted) - sizes[index];
      // The array is copied once, at the first note, so a conversation that fits comes back as it was.
      if (fitted === messages) {
        fitted = messages.slice();
      }
      fitted[index] = noted;
    }
  }
  return fitted;
}
