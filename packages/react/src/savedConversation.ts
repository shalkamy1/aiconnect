// A conversation a site keeps for the rest of the tab's visit, under a name it gives (`persist`): the turns the
// module shows, the transcript the model reads, whether the module was open and the web account that answered, in
// the tab's sessionStorage under `aiconnect:chat:<name>`. A page that loads again, such as the next page of a site
// whose every link loads a new page, takes the conversation back where it stopped. The browser keeps sessionStorage
// with the tab: a tab the visitor reopens, or a browser that restores its last session, gets it back. New chat,
// signing out of a web account, a wallet that no longer connects the site and `forgetConversation` forget it. Chats
// with one name share their conversation from page to page; the chats of one page each take their own
// (`claimConversation`).
//
// It keeps what the conversation needs to go on, in a size that leaves the tab's storage to the rest of the page,
// whose web account sign in waits in the same storage. The files the visitor attached and the images the tools
// returned give way to notes, since one photo would fill the storage; their chips keep their name and size. A turn
// that failed stays out, and an answer still streaming when the page left is kept as stopped. Past
// `SAVED_CONVERSATION_LIMIT` characters the oldest exchanges give way. A conversation that does not read back, or
// that another version of this format wrote, is dropped.

import { toolResultsForModel } from '@tensorpass/aiconnect';
import type { ChatMessage, WebAccountId } from '@tensorpass/aiconnect';
import type { PreparedAttachment } from '@tensorpass/aiconnect/attachments';
import { withoutAttachments } from './transcriptBudget.ts';
import type { ChatTurn } from './useAiChat.ts';

export const CONVERSATION_FORMAT = 1;

// About 2 MB in the UTF-16 the browser stores, under half of the 5 MB a browser gives a site's sessionStorage.
export const SAVED_CONVERSATION_LIMIT = 1_000_000;

const KEY_PREFIX = 'aiconnect:chat:';

export interface SavedConversation {
  turns: ChatTurn[];
  // The messages after the instructions: the page that takes the conversation back gives its own.
  transcript: ChatMessage[];
  open: boolean;
  // The web account that answered the conversation, or null for the wallet. A page connected to another one
  // forgets the conversation in place of sending it to that account.
  account: WebAccountId | null;
}

interface StoredConversation extends SavedConversation {
  format: number;
}

// What a conversation holds as it runs: its turns, its transcript from the instructions on, and whether an answer
// is still streaming.
export interface RunningConversation {
  turns: ChatTurn[];
  transcript: ChatMessage[];
  busy: boolean;
}

function attempt<T>(work: () => T): T | null {
  try {
    return work();
  } catch {
    return null;
  }
}

// The tab's storage, or null where there is no page, and where the browser blocks it: reading `sessionStorage`
// throws there. Read from the page's window, since Node has a `sessionStorage` of its own, which every visitor of a
// server render would share.
export function tabStorage(): Storage | null {
  return attempt(() => (globalThis as { window?: Window }).window?.sessionStorage ?? null);
}

export function conversationKey(name: string): string {
  return KEY_PREFIX + name;
}

// A file the visitor attached without its data: its chip keeps the name, the size and the kind. `source`, the PDF
// a question asked again reads, goes too.
function fileWithoutData({ name, size, kind, part, bytes }: PreparedAttachment): PreparedAttachment {
  return { name, size, kind, bytes, part: { ...part, url: '' } };
}

function turnWithoutFiles(turn: ChatTurn): ChatTurn {
  return turn.attachments ? { ...turn, attachments: turn.attachments.map(fileWithoutData) } : turn;
}

// The conversation as it is kept: the turns without the failed ones, an answer still streaming flagged as stopped,
// the files and the tools' images as notes, and the transcript without its instructions.
export function keptConversation({ turns, transcript, busy }: RunningConversation):
  Pick<SavedConversation, 'turns' | 'transcript'> {
  const ended = busy && turns.length > 0 ? turns.with(-1, { ...turns.at(-1)!, stopped: true }) : turns;
  const messages = toolResultsForModel(transcript.slice(1), false)
    .map((message) => (message.role === 'user' ? withoutAttachments(message) : message));
  return { turns: ended.filter((turn) => !turn.failed).map(turnWithoutFiles), transcript: messages };
}

// Whether a turn's exchange reached the transcript: a turn that was stopped or failed, or whose question the guard
// stopped, added nothing to it.
function reachedTranscript(turn: ChatTurn): boolean {
  return !turn.stopped && !turn.failed && turn.blocked !== 'question';
}

// The transcript in exchanges, each a visitor's message with what answered it.
function exchangesOf(transcript: ChatMessage[]): ChatMessage[][] {
  const exchanges: ChatMessage[][] = [];
  for (const message of transcript) {
    if (message.role === 'user' || exchanges.length === 0) {
      exchanges.push([message]);
    } else {
      exchanges.at(-1)!.push(message);
    }
  }
  return exchanges;
}

// The serialized pieces of one list of the stored record, and the characters they take once joined by commas.
class JoinedList {
  readonly pieces: string[] = [];
  length = 0;

  // The characters the list takes once `pieces` more join it.
  lengthWith(pieces: string[]): number {
    const added = pieces.reduce((sum, piece) => sum + piece.length + 1, 0);
    return this.length + added - (this.pieces.length === 0 && pieces.length > 0 ? 1 : 0);
  }

  add(pieces: string[]): void {
    this.length = this.lengthWith(pieces);
    this.pieces.push(...pieces);
  }
}

// The record as JSON, written from its serialized turns and messages, newest first, as JSON.stringify writes it.
function joined(head: Omit<StoredConversation, 'turns' | 'transcript'>, turns: string[], messages: string[]) {
  const fields = JSON.stringify(head).slice(0, -1);
  return `${fields},"turns":[${turns.toReversed().join(',')}],"transcript":[${messages.toReversed().join(',')}]}`;
}

// The conversation as stored, with as many of its newest turns as fit `limit`, each with the exchange it added to
// the transcript, paired by position from the newest. Each turn and message is serialized once, and none past the
// first that does not fit, so a long conversation costs the size it keeps. Null when the record does not fit even
// empty of them.
export function storedText(conversation: SavedConversation, limit = SAVED_CONVERSATION_LIMIT): string | null {
  const { turns, transcript, open, account } = conversation;
  const head = { format: CONVERSATION_FORMAT, account, open };
  const base = joined(head, [], []).length;
  const exchanges = exchangesOf(transcript);
  const keptTurns = new JoinedList();
  const keptMessages = new JoinedList();
  for (const turn of turns.toReversed()) {
    const exchange = reachedTranscript(turn) ? exchanges.pop() ?? [] : [];
    const turnText = [JSON.stringify(turn)];
    const messageTexts = exchange.toReversed().map((message) => JSON.stringify(message));
    if (base + keptTurns.lengthWith(turnText) + keptMessages.lengthWith(messageTexts) > limit) {
      break;
    }
    keptTurns.add(turnText);
    keptMessages.add(messageTexts);
  }
  return base > limit ? null : joined(head, keptTurns.pieces, keptMessages.pieces);
}

export function forgetSaved(name: string, storage: Storage | null = tabStorage()): void {
  attempt(() => storage?.removeItem(conversationKey(name)));
}

// The chats of the page that keep their conversation, by name, each with what starts it over.
const claimed = new Map<string, Set<() => void>>();

// Claims `name` for one chat of the page, with what starts that chat over when the site forgets its conversation,
// and returns its release. Two chats of one page under one name would each write its own conversation over the
// other's, so the second one is reported in the console: chats with one name share their conversation from page to
// page, and the chats of one page each take a name of their own.
export function claimConversation(name: string, startOver: () => void = () => undefined): () => void {
  const chats = claimed.get(name) ?? new Set<() => void>();
  const own = () => startOver();
  chats.add(own);
  claimed.set(name, chats);
  if (chats.size === 2) {
    console.error(`Two chats of this page keep their conversation under persist="${name}". Give each chat of a page `
      + 'a name of its own: chats with one name share their conversation from page to page, not on one page.');
  }
  return () => {
    chats.delete(own);
    if (chats.size === 0) {
      claimed.delete(name);
    }
  };
}

// Forgets the conversation kept under `name` and starts the page's chats kept under it over, as a site does when its
// visitor signs out of the site's own account, so the next person at that computer does not see the answers of the
// signed in account.
export function forgetConversation(name: string): void {
  forgetSaved(name);
  for (const startOver of [...claimed.get(name) ?? []]) {
    startOver();
  }
}

const ROLES = new Set<unknown>(['user', 'assistant', 'tool']);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const isTurn = (value: unknown): boolean => isRecord(value) && typeof value.question === 'string'
  && typeof value.answer === 'string' && Array.isArray(value.tools);

const isMessage = (value: unknown): boolean => isRecord(value) && ROLES.has(value.role);

function isStored(value: unknown): value is StoredConversation {
  return isRecord(value) && value.format === CONVERSATION_FORMAT && typeof value.open === 'boolean'
    && (value.account === null || typeof value.account === 'string')
    && Array.isArray(value.turns) && value.turns.every(isTurn)
    && Array.isArray(value.transcript) && value.transcript.every(isMessage);
}

// The conversation kept under `name`, or null. One that does not read back is forgotten.
export function readConversation(name: string, storage: Storage | null = tabStorage()): SavedConversation | null {
  const text = attempt(() => storage?.getItem(conversationKey(name)) ?? null);
  if (!text) {
    return null;
  }
  const stored: unknown = attempt(() => JSON.parse(text));
  if (!isStored(stored)) {
    forgetSaved(name, storage);
    return null;
  }
  const { turns, transcript, open, account } = stored;
  return { turns, transcript, open, account };
}

// Whether the conversation may go on with `account` answering: the account that answered it, or any account for a
// conversation with no exchange yet.
export function belongsTo(saved: SavedConversation, account: WebAccountId | null): boolean {
  return saved.account === account || (saved.turns.length === 0 && saved.transcript.length === 0);
}

// Keeps the conversation under `name`. An empty conversation of a closed module leaves nothing behind. A storage that
// refuses the write, as a full one does, keeps nothing either, rather than an earlier conversation the next page
// would take back without its last exchanges.
export function writeConversation(name: string, conversation: SavedConversation,
  storage: Storage | null = tabStorage()): void {
  const key = conversationKey(name);
  const empty = conversation.turns.length === 0 && conversation.transcript.length === 0;
  const text = empty && !conversation.open ? null : storedText(conversation);
  const written = text !== null && attempt(() => {
    storage?.setItem(key, text);
    return true;
  }) === true;
  if (!written) {
    attempt(() => storage?.removeItem(key));
  }
}

// Keeps whether the module is open beside the conversation kept under `name`.
export function keepOpen(name: string, open: boolean, storage: Storage | null = tabStorage()): void {
  const saved = readConversation(name, storage) ?? { turns: [], transcript: [], open: false, account: null };
  writeConversation(name, { ...saved, open }, storage);
}

// Whether a module opens again on the page that took its conversation back: the visitor left it open, and it does not
// cover that page, as the panel and the popup on a phone, and the full page mode anywhere, would.
export function reopens(name: string, covers: boolean, storage: Storage | null = tabStorage()): boolean {
  return !covers && readConversation(name, storage)?.open === true;
}
