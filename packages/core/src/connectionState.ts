// What a site sees of its connection to the visitor's AI: the wallet being looked for, missing, asked or
// connected, and, without the wallet, an account the visitor signs in to on the page.

import type { Dictation } from './dictation.ts';
import type { WalletFailureCode } from './failures.ts';
import type { ProviderSession, ReadableParts } from './types.ts';
import type { WalletRefusal } from './walletProvider.ts';
import type { WebAccountId } from './webAccounts/webAccountStore.ts';

// Why a web sign in did not go through: the visitor cancelled it on the provider's page, it failed, or it
// was left open longer than a sign in waits.
export interface WebSignInFailure {
  account: WebAccountId;
  reason: 'declined' | 'failed' | 'expired';
  message: string;
}

// A key the sign out could not end, which keeps working until the visitor deletes it at `url`: OpenRouter's,
// whose keys only the visitor's own account deletes.
export interface ActiveWebKey {
  account: WebAccountId;
  url: string;
}

export type ConnectionState =
  | { status: 'checking' }
  | { status: 'noWallet'; signInFailure?: WebSignInFailure; activeKey?: ActiveWebKey }
  | { status: 'disconnected' }
  | { status: 'connecting' }
  | { status: 'signingIn'; account: WebAccountId }
  // `account` names the web account that answers; it is absent when the wallet answers. `reads` says what
  // the model reads besides text, when the wallet or OpenRouter's catalog says it; `dictation` is there when the
  // account transcribes the visitor's voice. `toolImages` is true when the wallet, or the page for an OpenRouter
  // account, takes images inside a tool result.
  | {
    status: 'connected';
    providerName: string;
    model?: string;
    session: ProviderSession;
    account?: WebAccountId;
    reads?: ReadableParts;
    dictation?: Dictation;
    toolImages?: boolean;
  }
  // `code` says what failed, which the site words for the visitor (failures.ts).
  | { status: 'error'; message: string; reason?: WalletRefusal; code?: WalletFailureCode };

export type ConnectedState = Extract<ConnectionState, { status: 'connected' }>;

/**
 * Whether the connection carries the images of tool results to a model that reads them: the wallet or the web
 * account takes them, and the model is known to read images. An older wallet, which refuses a chat whose tool
 * message holds parts, and a model whose reading is unknown get none.
 */
export function takesToolImages(state: ConnectionState): boolean {
  return state.status === 'connected' && state.toolImages === true && state.reads?.image === true;
}
