// How a module that floats over the page opens and closes: the open state, kept by the site or by
// the module; Escape to close, which the connect window takes first while it is open; the page held
// behind the module while it covers the screen (pageLock.ts); focus moved into the module on open and
// back to the module's button on close. useFocusTrap.ts keeps the focus inside the full page mode while it
// is open. A module whose conversation is kept under a `persist` name keeps whether it is open beside it, and
// opens again on the next page where it leaves that page usable.

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { useAiConnect } from '../AiConnectProvider.tsx';
import { COVERS_SCREEN, pointsByTouch, useMediaQuery } from './mediaQuery.ts';
import { isImeKey } from './inputMethod.ts';
import { useCoveringLayer } from './pageLock.ts';
import { keepOpen, reopens } from '../savedConversation.ts';
import type { AiOverlayProps } from './types.ts';

// When a module covers the screen: the full page mode always, the panel and the popup on a phone, where
// forms.css gives them the whole screen. On a wider screen the page beside them stays usable.
export type OverlayCover = 'always' | 'phone';

export interface OverlayRefs {
  layerRef: RefObject<HTMLElement | null>;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  launcherRef: RefObject<HTMLButtonElement | null>;
}

// The conversation a module keeps under its `persist` name, and whether this page took it back.
export interface KeptOpen {
  persist?: string;
  restored: boolean;
}

function useOpenState({ open, defaultOpen = false, onOpenChange }: AiOverlayProps, persist?: string) {
  const [own, setOwn] = useState(defaultOpen);
  // `restored` marks the opening of a module the visitor left open on the page before, which the visitor did not ask
  // for on this page.
  const setOpen = useCallback((next: boolean, restored = false) => {
    setOwn(next);
    onOpenChange?.(next, { restored });
    if (persist) {
      keepOpen(persist, next);
    }
  }, [onOpenChange, persist]);
  return [open ?? own, setOpen] as const;
}

// Opens the module again once the page took back a conversation the visitor left open, where the module leaves
// the page usable. The panel and the popup on a phone, and the full page mode anywhere, would cover the page the
// visitor just opened, so they stay closed there, the conversation kept for when the visitor opens them. It
// happens once: a rotation later leaves the module as the visitor has it.
function useReopen({ persist, restored }: KeptOpen, covers: boolean,
  setOpen: (open: boolean, restored: boolean) => void) {
  const done = useRef(false);
  useEffect(() => {
    if (!restored || done.current) {
      return;
    }
    done.current = true;
    if (persist && reopens(persist, covers)) {
      setOpen(true, true);
    }
  }, [restored, persist, covers, setOpen]);
}

function useEscape(open: boolean, close: () => void) {
  const { isPickerOpen } = useAiConnect();
  useEffect(() => {
    if (!open || isPickerOpen) {
      return undefined;
    }
    const onKey = (event: KeyboardEvent) => {
      // An input method's Escape drops the word being written in the question box.
      if (event.key === 'Escape' && !isImeKey(event)) {
        close();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, isPickerOpen, close]);
}

// On open the focus moves to the question box, or to the module itself on a touch screen, where the
// box would open the keyboard before the visitor asks for it. On close it goes back to the module's
// button, or, for a module the site opened from its own control, to the element that held it before.
function useFocusOnOpen(open: boolean, { layerRef, fieldRef, launcherRef }: OverlayRefs) {
  const wasOpen = useRef(open);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (open === wasOpen.current) {
      return;
    }
    wasOpen.current = open;
    if (open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      (pointsByTouch() ? layerRef.current : fieldRef.current ?? layerRef.current)?.focus();
    } else {
      (launcherRef.current ?? opener.current)?.focus();
    }
  }, [open, layerRef, fieldRef, launcherRef]);
}

export function useOverlay(props: AiOverlayProps, cover: OverlayCover, kept: KeptOpen = { restored: false }) {
  const [open, setOpen] = useOpenState(props, kept.persist);
  const layerRef = useRef<HTMLElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const layerId = useId();
  const show = useCallback(() => setOpen(true), [setOpen]);
  const close = useCallback(() => setOpen(false), [setOpen]);
  const toggle = useCallback(() => setOpen(!open), [setOpen, open]);
  useEscape(open, close);
  // The page is held before the focus moves, so the position the lock gives back is the visitor's.
  const phone = useMediaQuery(COVERS_SCREEN);
  const covers = cover === 'always' || phone;
  useCoveringLayer(layerRef, open && covers);
  useReopen(kept, covers, setOpen);
  useFocusOnOpen(open, { layerRef, fieldRef, launcherRef });
  return { open, show, close, toggle, layerRef, fieldRef, launcherRef, titleId, layerId };
}
