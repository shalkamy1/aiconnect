// What `useAiChat` does with a conversation the site keeps under a `persist` name (savedConversation.ts): the name,
// read once; taking back what an earlier page kept once the page knows which AI answers it; keeping the conversation
// each time an answer ends and as the page goes; and starting the chat over when the site forgets it.

import { useEffect, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { createChatGuard } from '@tensorpass/aiconnect';
import type { AiConnect, ChatGuard, ChatMessage, ConnectionState, GuardPolicy } from '@tensorpass/aiconnect';
import {
  belongsTo, claimConversation, forgetSaved, keptConversation, readConversation, writeConversation,
} from './savedConversation.ts';
import type { SavedConversation } from './savedConversation.ts';
import type { ChatTurn } from './useAiChat.ts';

// The states in which no AI answers the page: the visitor disconnected the site in the wallet, signed out of the
// web account, or has neither. A conversation an earlier page kept is forgotten there.
const UNCONNECTED = new Set<ConnectionState['status']>(['disconnected', 'noWallet']);

// What keeping a conversation reads from the hook and writes back into it.
export interface KeptChat {
  name?: string;
  client: AiConnect;
  system: string;
  guards?: GuardPolicy;
  transcript: RefObject<ChatMessage[]>;
  activeGuard: RefObject<ChatGuard | null>;
  setGuard: Dispatch<SetStateAction<ChatGuard | null>>;
  setTurns: Dispatch<SetStateAction<ChatTurn[]>>;
  running: { turns: ChatTurn[]; busy: boolean };
  // Starts the chat over, as New chat does.
  reset: () => void;
}

// The name the chat keeps its conversation under, read once, as the chat starts: a chat whose name changed would
// write one conversation under another's name. A site moves a chat to another name by mounting it again, as the Web
// Components do when `persist` changes.
export function useConversationName(persist?: string): string | undefined {
  const [name] = useState(persist);
  useEffect(() => {
    if (persist !== name) {
      console.error(`A chat keeps its conversation under the persist name it started with, "${name ?? ''}", not `
        + `"${persist ?? ''}". Mount the chat again, with a new key, to keep it under another name.`);
    }
  }, [persist, name]);
  return name;
}

// Puts a kept conversation back, before any question this page already sent, under this page's instructions. Its
// guard reads what the visitor wrote and what the tools returned, so the answers taken back draw their links.
function putBack(saved: SavedConversation, kept: KeptChat): void {
  kept.transcript.current = [
    { role: 'system', content: kept.system }, ...saved.transcript, ...kept.transcript.current.slice(1),
  ];
  const guard = kept.activeGuard.current ?? createChatGuard(kept.guards);
  guard.remember(kept.transcript.current);
  kept.activeGuard.current = guard;
  kept.setGuard(guard);
  kept.setTurns((current) => [...saved.turns, ...current]);
}

// Keeps the conversation with the account that answers it. A page no AI answers keeps nothing, so a conversation
// forgotten as the visitor disconnected is not written back as the page goes.
function save(name: string, kept: KeptChat): void {
  const { state } = kept.client;
  if (state.status !== 'connected') {
    return;
  }
  const open = readConversation(name)?.open ?? false;
  const conversation = keptConversation({ ...kept.running, transcript: kept.transcript.current });
  writeConversation(name, { ...conversation, open, account: state.account ?? null });
}

// Takes back what an earlier page kept under `name`, when the account that answers this page answered it. A
// conversation of another account is forgotten, since its questions and its tools' results belong to that account.
function takeBack(name: string, state: Extract<ConnectionState, { status: 'connected' }>, kept: KeptChat): boolean {
  const saved = readConversation(name);
  if (!saved) {
    return false;
  }
  if (!belongsTo(saved, state.account ?? null)) {
    forgetSaved(name);
    return false;
  }
  putBack(saved, kept);
  return true;
}

// Once the page knows an AI answers it, takes back what an earlier page kept, and forgets it whenever no AI answers.
// A wallet that is locked or failed waits for the visitor. `settled` turns true from then on.
function useTakeBack(
  name: string | undefined, client: AiConnect, latest: RefObject<KeptChat>, settled: RefObject<boolean>,
) {
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    if (!name) {
      return undefined;
    }
    let live = true;
    const follow = (state: ConnectionState) => {
      if (UNCONNECTED.has(state.status)) {
        forgetSaved(name);
        settled.current = true;
      } else if (state.status === 'connected' && !settled.current) {
        settled.current = true;
        setRestored(takeBack(name, state, latest.current));
      }
    };
    void client.settledState().then((state) => live && follow(state));
    const unsubscribe = client.subscribe(follow);
    return () => {
      live = false;
      unsubscribe();
    };
  }, [client, name, latest, settled]);
  return restored;
}

// Keeps the conversation each time an answer ends and as the page goes, once the page took back what an earlier
// page kept: the empty conversation a page opens with replaces nothing.
function useSaving(
  name: string | undefined, { turns, busy }: KeptChat['running'], latest: RefObject<KeptChat>,
  settled: RefObject<boolean>,
) {
  useEffect(() => {
    if (name && settled.current && !busy) {
      save(name, latest.current);
    }
  }, [name, turns, busy, latest, settled]);
  useEffect(() => {
    if (!name || typeof window === 'undefined') {
      return undefined;
    }
    const onHide = () => settled.current && save(name, latest.current);
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [name, latest, settled]);
}

// Keeps the conversation under the chat's name, and claims the name for this chat of the page, which starts over
// when the site forgets the conversation (`forgetConversation`). Returns whether the page took a kept conversation
// back, for a module to open again where the visitor left it.
export function useKeptConversation(kept: KeptChat): boolean {
  const { name } = kept;
  const settled = useRef(false);
  const latest = useRef(kept);
  useEffect(() => {
    latest.current = kept;
  });
  useEffect(() => (name ? claimConversation(name, () => latest.current.reset()) : undefined), [name]);
  const restored = useTakeBack(name, kept.client, latest, settled);
  useSaving(name, kept.running, latest, settled);
  return restored;
}
