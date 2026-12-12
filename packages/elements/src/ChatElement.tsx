// `<aiconnect-chat>`: the chat module in one of its four forms, chosen by `variant` (`inline`, the
// default, `panel`, `popup` or `page`). The forms that open over the page follow the `open`
// attribute, which the element sets and clears itself as the visitor opens and closes them, and
// announce each change with an `aiconnect-toggle` event, whose `restored` is true when a chat kept under `persist`
// opens again because the visitor left it open on the page before. `persist="<name>"` keeps the conversation for the
// rest of the tab's visit, so the chat of the next page with the same name takes it back. A new name mounts the chat
// again, under that name, and `forget()` forgets the conversation and starts the chat over.

import type { ComponentType } from 'react';
import type { ToolSource } from '@tensorpass/aiconnect';
import { AiChatInline, AiChatPage, AiChatPanel, AiChatPopup, forgetConversation } from '@tensorpass/aiconnect-react';
import type { AiChatPanelProps } from '@tensorpass/aiconnect-react';
import { moduleProps, persistOf, SHARED_ATTRIBUTES } from './moduleAttributes.ts';
import { ModuleElement } from './ModuleElement.tsx';

const OVERLAYS: Record<string, ComponentType<AiChatPanelProps>> = {
  panel: AiChatPanel,
  popup: AiChatPopup,
  page: AiChatPage,
};

export class ChatElement extends ModuleElement {
  static observedAttributes = [...SHARED_ATTRIBUTES, 'variant', 'open', 'hide-launcher', 'launcher-label', 'persist'];

  get open(): boolean {
    return this.hasAttribute('open');
  }

  set open(value: boolean) {
    this.toggleAttribute('open', value);
  }

  show(): void {
    this.open = true;
  }

  hide(): void {
    this.open = false;
  }

  // Forgets the conversation kept under `persist` and starts the chat over, as a page does when its visitor signs out
  // of the site's own account, so the next person at that computer does not see it.
  forget(): void {
    const name = persistOf(this);
    if (name) {
      forgetConversation(name);
    }
  }

  #openChange = (open: boolean, { restored }: { restored: boolean }): void => {
    this.open = open;
    this.dispatchEvent(new CustomEvent('aiconnect-toggle', {
      detail: { open, restored }, bubbles: true, composed: true,
    }));
  };

  protected module(tools: ToolSource | undefined) {
    const variant = this.getAttribute('variant') ?? 'inline';
    const props = { ...moduleProps(this), tools, footer: this.footer(), persist: persistOf(this) };
    if (variant === 'inline') {
      return <AiChatInline key={props.persist} {...props} />;
    }
    const Overlay = OVERLAYS[variant];
    if (!Overlay) {
      console.error(`<aiconnect-chat> takes the variant inline, panel, popup or page, not ${variant}.`);
      return null;
    }
    const launcherLabel = this.getAttribute('launcher-label') ?? undefined;
    return (
      <Overlay key={props.persist} {...props} open={this.open} onOpenChange={this.#openChange}
        hideLauncher={this.hasAttribute('hide-launcher')} launcherLabel={launcherLabel} />
    );
  }
}
