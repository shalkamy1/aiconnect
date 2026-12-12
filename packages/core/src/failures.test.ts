import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failureCodeOf, isFailureCode, refusalCodeOf, WALLET_FAILURE_CODES } from './failures.ts';
import { WalletRequestError } from './walletProvider.ts';

test('a failure with a known code keeps it, and an unknown code is read from the status', () => {
  assert.equal(failureCodeOf(new WalletRequestError('x', 402, undefined, 'plan_inactive')), 'plan_inactive');
  assert.equal(failureCodeOf({ status: 400, code: 'something_else' }), null);
  assert.equal(isFailureCode('wallet_locked'), true);
  assert.equal(isFailureCode('plan_unknown'), false);
  assert.equal(new Set(WALLET_FAILURE_CODES).size, WALLET_FAILURE_CODES.length);
});

test('an older wallet\'s failures are read from their reason and status', () => {
  assert.equal(failureCodeOf({ status: 403, reason: 'declined' }), 'site_declined');
  assert.equal(failureCodeOf({ status: 403, reason: 'closed' }), 'wallet_window_closed');
  assert.equal(failureCodeOf({ status: 503, reason: 'interrupted' }), 'wallet_stopped');
  assert.equal(failureCodeOf({ status: 410 }), 'wallet_updated');
  assert.equal(failureCodeOf({ status: 429 }), 'account_limit');
  assert.equal(failureCodeOf({ status: 502 }), 'provider_down');
  assert.equal(failureCodeOf({ status: 403 }), null);
  assert.equal(failureCodeOf(new Error('Failed to fetch')), null);
});

test('an account\'s refusal is named by its provider\'s code, then its status', () => {
  assert.equal(refusalCodeOf(402, 'plan_inactive'), 'plan_inactive');
  assert.equal(refusalCodeOf(429, 'plan_site_rate_limited'), 'site_busy');
  assert.equal(refusalCodeOf(401, 'plan_token_invalid'), 'account_signed_out');
  assert.equal(refusalCodeOf(400, 'context_length_exceeded'), 'conversation_too_long');
  assert.equal(refusalCodeOf(429, 'insufficient_quota'), 'account_no_credit');
  assert.equal(refusalCodeOf(400, 'toString'), 'provider_refused');
  for (const budget of ['openrouter_key_limit', 'openrouter_workspace_budget', 'openrouter_guardrail_budget']) {
    assert.equal(refusalCodeOf(403, budget), 'account_limit');
  }
  assert.equal(refusalCodeOf(402, 'openrouter_in_flight_budget'), 'account_limit');
  const byStatus: [number | undefined, string][] = [
    [undefined, 'provider_unreachable'], [401, 'account_signed_out'], [403, 'provider_refused'],
    [402, 'account_no_credit'], [413, 'conversation_too_long'], [429, 'account_limit'], [503, 'provider_down'],
    [404, 'model_unavailable'], [400, 'provider_refused'],
  ];
  for (const [status, code] of byStatus) {
    assert.equal(refusalCodeOf(status), code);
  }
});

test('an invalid key is told from other bad requests by its code, and a model not found by its status', () => {
  assert.equal(refusalCodeOf(401, 'invalid_api_key'), 'account_key_invalid');
  assert.equal(refusalCodeOf(400, 'API_KEY_INVALID'), 'account_key_invalid');
  // Gemini's OpenAI compatible endpoint gives every bad request, an invalid key among them, this one code.
  assert.equal(refusalCodeOf(400, 'INVALID_ARGUMENT'), 'provider_refused');
  assert.equal(refusalCodeOf(404, 'model_not_found'), 'model_unavailable');
  assert.equal(refusalCodeOf(404, 'NOT_FOUND'), 'model_unavailable');
});
