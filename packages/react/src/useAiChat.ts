// A conversation with the visitor's own model, using the site's tools. The site renders `turns`:
// what the visitor asked, the answer as it streams, and every tool call with its raw result, so
// tool results can be shown as the site's own cards. `stop` ends the answer in the wallet too, and
// the turn keeps the text streamed so far. Every conversation runs under its guards, tuned with
// `guards`: a question or an answer they stop shows the site's safe answer in its place, and
// `linkAllowed` tells the interface which links of an answer it may draw. A question may carry the files
// the visitor attached, which reach the model as the account that answers reads them, and the images the site's
// tools return reach a model that reads them unless the site sets `toolImages: false`. A site that gives the
// conversation a name in `persist` keeps it for the rest of the tab's visit, so the next page it loads takes it back
// (savedConversation.ts).

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import {
  appendAnswer, createChatGuard, failureCodeOf, GuardStop, runConversation, takesToolImages, toolResultsForModel,
} from '@tensorpass/aiconnect';
import type {
  AiConnect, ChatGuard, ChatMessage, ConnectionState, ContentPart, ConversationHooks, GuardPolicy, ProviderSession,
  ReadableParts, ToolCall, ToolSource, WalletFailureCode,
} from '@tensorpass/aiconnect';
import { partsForModel, UNKNOWN_READS } from '@tensorpass/aiconnect/attachments';
import type { PreparedAttachment } from '@tensorpass/aiconnect/attachments';
import { useAiConnect } from './AiConnectProvider.tsx';
import { failureText } from './messages.ts';
import type { FailureMessages, ModuleMessages } from './messages.ts';
import { forgetSaved } from './savedConversation.ts';
import { withinRequestBudget } from './transcriptBudget.ts';
import { useConversationName, useKeptConversation } from './useKeptConversation.ts';

export interface ToolActivity {
  call: ToolCall;
  result: string | null;
  // False for a tool the site keeps out of the `visibleTools` of its guards, whose activity the
  // interface does not show.
  visible?: boolean;
}

// A question as the visitor sends it: the text they typed or dictated and the files they attached.
export interface AskedQuestion {
  text: string;
  attachments: PreparedAttachment[];
}

export interface ChatTurn {
  question: string;
  // The files the visitor attached to the question.
  attachments?: PreparedAttachment[];
  // The attached images and pages the answering model does not read, such as images for a text only model.
  unread?: number;
  answer: string;
  tools: ToolActivity[];
  // The guard stopped the question before it left the page, or the answer as it came; `answer` then
  // holds the site's safe answer.
  blocked?: 'question' | 'answer';
  // The answer was stopped before its end, by `stop` or by a question sent while it ran; `answer` keeps the
  // words written until then.
  stopped?: boolean;
  // The answer failed; the hook's `error` says why while it is the last turn. A failed turn adds nothing to the
  // conversation the model reads.
  failed?: boolean;
}

export interface UseAiChatOptions {
  system: string;
  tools?: ToolSource;
  // The site's own values for the guards every conversation runs under, read at the conversation's first
  // question.
  guards?: GuardPolicy;
  // Whether the images the site's tools return reach a model that reads them; on unless `false`. The guards read
  // text only, so a site whose tools return images it does not control turns them off.
  toolImages?: boolean;
  // A name to keep the conversation under for the rest of the tab's visit, so the next page the site loads takes
  // it back. Chats with the same name on different pages share it; the chats of one page each take their own. Read
  // once, as the chat starts. Left out, the conversation ends with the page.
  persist?: string;
}

// Before the first question there is no answer, so no link to draw.
const NO_LINKS = () => false;

function updateLast(turns: ChatTurn[], change: (turn: ChatTurn) => ChatTurn): ChatTurn[] {
  return [...turns.slice(0, -1), change(turns.at(-1)!)];
}

// The writes of one question's run. A run that was stopped, by `stop`, by `reset` or by a question sent while it
// ran, writes nothing more: the last turn may by then be another question's, and a session may end a stopped
// answer with the text it had in place of an error. The transcript keeps the exchanges of the runs that ended.
// The run flags its turn as stopped the moment it stops, when that turn is still the last: a question sent while
// it ran stops it before adding its own turn.
interface RunWrites {
  updateTurn: (change: (turn: ChatTurn) => ChatTurn) => void;
  keep: (messages: ChatMessage[]) => void;
}

function runWrites(
  signal: AbortSignal, setTurns: Dispatch<SetStateAction<ChatTurn[]>>, transcript: RefObject<ChatMessage[]>,
): RunWrites {
  signal.addEventListener('abort', () => {
    setTurns((current) => updateLast(current, (turn) => ({ ...turn, stopped: true })));
  }, { once: true });
  return {
    updateTurn: (change) => {
      if (!signal.aborted) {
        setTurns((current) => updateLast(current, change));
      }
    },
    keep: (messages) => {
      if (!signal.aborted) {
        transcript.current = [...transcript.current, ...messages];
      }
    },
  };
}

// Writes the conversation's progress into the last turn, as the answer streams and the tools run. The
// words the model writes after a tool call start a paragraph of their own: `appendAnswer` joins them after
// the same tool calls as the answer guard does, so the guard reads the answer as the turn shows it.
function lastTurnHooks(updateTurn: RunWrites['updateTurn'], guard: ChatGuard): ConversationHooks {
  let newStep = false;
  return {
    onText: (delta) => {
      const opensStep = newStep;
      newStep = false;
      updateTurn((turn) => ({ ...turn, answer: appendAnswer(turn.answer, delta, opensStep) }));
    },
    onToolCall: (call) => {
      newStep = true;
      updateTurn((turn) => ({
        ...turn, tools: [...turn.tools, { call, result: null, visible: guard.toolVisible(call.name) }],
      }));
    },
    onToolResult: (call, result) => updateTurn((turn) => ({
      ...turn, tools: turn.tools.map((activity) => (activity.call.id === call.id ? { ...activity, result } : activity)),
    })),
  };
}

interface QuestionRun {
  session: ProviderSession;
  // Whether the tools' images reach the model of this question.
  toolImages: boolean;
  tools?: ToolSource;
  guard: ChatGuard;
  transcript: RefObject<ChatMessage[]>;
  asked: ChatMessage;
  signal: AbortSignal;
  writes: RunWrites;
}

// Runs one question on the visitor's model and keeps the exchange in the transcript. A question that
// was stopped or failed adds nothing to it.
// The tools' images of earlier questions count in the request as the model will read them, so they give way
// before the visitor's attachments do.
async function answerQuestion({ session, toolImages, tools, guard, transcript, asked, signal, writes }: QuestionRun) {
  const added = await runConversation({
    session,
    tools,
    guard,
    toolImages,
    messages: withinRequestBudget(toolResultsForModel([...transcript.current, asked], toolImages)),
    signal,
    ...lastTurnHooks(writes.updateTurn, guard),
  });
  writes.keep([asked, ...added]);
}

// Shows the safe answer in place of what a guard stopped: the site's own, or the module's words for a
// stopped question or answer. A stopped answer stays in the transcript as the safe answer, so the model
// reads the exchange without the text it should not have written; a stopped question never reaches it.
function showStop(stop: GuardStop, run: QuestionRun, copy: ModuleMessages) {
  const safeAnswer = run.guard.policy.safeAnswer ?? (stop.stage === 'question' ? copy.guardQuestion : copy.guardAnswer);
  run.writes.updateTurn((turn) => ({ ...turn, answer: safeAnswer, blocked: stop.stage }));
  if (stop.stage === 'answer') {
    run.writes.keep([run.asked, { role: 'assistant', content: safeAnswer }]);
  }
}

// An answer that failed: its words, and its code (failures.ts of the core), by which the module offers what
// fits, such as the plans for a TensorPass account signed in on the page that has none.
export interface AnswerFailure {
  text: string;
  code: WalletFailureCode | null;
}

// The words of a failed answer, from its code. An account signed in on the page answers with no wallet.
function answerFailure(reason: unknown, connection: Extract<ConnectionState, { status: 'connected' }>,
  failures: SendContext['failures']): AnswerFailure {
  const host = connection.account ? null : failures.client.walletHost;
  return {
    text: failureText(reason, { account: connection.providerName, host, messages: failures.messages }),
    code: failureCodeOf(reason),
  };
}

// What a question's run needs from the hook besides the question.
interface SendContext {
  connection: Extract<ConnectionState, { status: 'connected' }>;
  // The site allows the tools' images.
  toolImages: boolean;
  guard: ChatGuard;
  tools?: ToolSource;
  transcript: RefObject<ChatMessage[]>;
  abort: RefObject<AbortController | null>;
  setTurns: Dispatch<SetStateAction<ChatTurn[]>>;
  setFailure: Dispatch<SetStateAction<AnswerFailure | null>>;
  setBusy: Dispatch<SetStateAction<boolean>>;
  copy: ModuleMessages;
  failures: { client: AiConnect; messages: FailureMessages };
}

// The visitor's message: the text, then the attachments as the account that answers reads them.
async function askedMessage(
  question: AskedQuestion, reads: ReadableParts, updateTurn: RunWrites['updateTurn'],
): Promise<ChatMessage> {
  if (question.attachments.length === 0) {
    return { role: 'user', content: question.text };
  }
  const { parts, unread } = await partsForModel(question.attachments, reads);
  if (unread) {
    updateTurn((turn) => ({ ...turn, unread }));
  }
  const text: ContentPart[] = question.text ? [{ type: 'text', text: question.text }] : [];
  return { role: 'user', content: [...text, ...parts] };
}

// What the model of the question reads, once the client knows it: an account signed in on the page looks it up in
// its provider's catalog, and the question waits for that lookup, so its files and its tools' images go as the model
// reads them. A stop ends the wait at once. The run takes the session and the tools' images of that state. A state
// that left `connected` meanwhile, as after a sign out, keeps the connection the question was sent on, whose session
// then answers why it cannot.
async function settledReads(run: QuestionRun, context: SendContext): Promise<ReadableParts> {
  const settled = await context.failures.client.settledState(run.signal);
  const connection = settled.status === 'connected' ? settled : context.connection;
  run.session = connection.session;
  run.toolImages = context.toolImages && takesToolImages(connection);
  return connection.reads ?? UNKNOWN_READS;
}

// Sends one question and writes its outcome: the answer, the guard's safe answer, or the failure. A question sent
// while an answer runs, as from a module's `ask` handle, stops that answer as `stop` does: it would otherwise go on
// writing into the new question's turn, and join the transcript after it once it ends.
async function sendQuestion(question: AskedQuestion, context: SendContext): Promise<void> {
  const { connection, guard, tools, transcript, abort, setTurns, setFailure, setBusy, copy, failures } = context;
  abort.current?.abort();
  const controller = new AbortController();
  const { signal } = controller;
  abort.current = controller;
  setBusy(true);
  setFailure(null);
  setTurns((current) => [...current, {
    question: question.text, attachments: question.attachments, answer: '', tools: [],
  }]);
  const run: QuestionRun = { session: connection.session, toolImages: false, tools, guard, transcript, signal,
    writes: runWrites(signal, setTurns, transcript), asked: { role: 'user', content: question.text } };
  try {
    const reads = await settledReads(run, context);
    run.asked = await askedMessage(question, reads, run.writes.updateTurn);
    // A question stopped while its files were read asks the model nothing.
    signal.throwIfAborted();
    await answerQuestion(run);
  } catch (reason) {
    if (reason instanceof GuardStop) {
      showStop(reason, run, copy);
    } else if (!signal.aborted) {
      // An answer the site stopped itself ends without an error.
      run.writes.updateTurn((turn) => ({ ...turn, failed: true }));
      setFailure(answerFailure(reason, connection, failures));
    }
  } finally {
    // A question sent after a stop has taken over; its own end clears `busy`. A run that ended is no longer
    // the one `stop` or the next question stops.
    if (abort.current === controller) {
      abort.current = null;
      setBusy(false);
    }
  }
}

export function useAiChat({ system, tools, guards, toolImages = true, persist }: UseAiChatOptions) {
  const { client, state, moduleMessages, failureMessages } = useAiConnect();
  const transcript = useRef<ChatMessage[]>([{ role: 'system', content: system }]);
  const abort = useRef<AbortController | null>(null);
  // The conversation's guard: created at its first question and kept until `reset`, in a ref for the
  // questions and in the state for the links the interface draws.
  const activeGuard = useRef<ChatGuard | null>(null);
  const [guard, setGuard] = useState<ChatGuard | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<AnswerFailure | null>(null);
  // The chat left the page: a question sent after it, as one queued while the visitor connected, asks nothing.
  const left = useRef(false);
  const name = useConversationName(persist);

  // The session is read from the client when the question is sent, so a question kept while the
  // wallet connected the site goes out as soon as the client is connected.
  const send = useCallback(async (question: string | AskedQuestion) => {
    const connection = client.state;
    const asked = typeof question === 'string' ? { text: question, attachments: [] } : question;
    const text = asked.text.trim();
    if (left.current || connection.status !== 'connected' || (!text && asked.attachments.length === 0)) {
      return;
    }
    activeGuard.current ??= createChatGuard(guards);
    setGuard(activeGuard.current);
    await sendQuestion({ ...asked, text }, { connection, toolImages, guard: activeGuard.current, tools, transcript,
      abort, setTurns, setFailure, setBusy, copy: moduleMessages, failures: { client, messages: failureMessages } });
  }, [client, tools, guards, toolImages, moduleMessages, failureMessages]);

  const stop = useCallback(() => abort.current?.abort(), []);

  // A module that leaves the page, as on a route change or when its element is removed, stops the answer it
  // runs and sends nothing more: either would go on streaming on the visitor's account, and run the site's tools,
  // for a turn no one sees. The cleanup reads the answer running at that moment, so it holds the ref and not its
  // value. StrictMode's second run of the effect finds the chat on the page again.
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      abort.current?.abort();
    };
  }, []);

  const reset = useCallback(() => {
    abort.current?.abort();
    transcript.current = [{ role: 'system', content: system }];
    activeGuard.current = null;
    setGuard(null);
    setTurns([]);
    setFailure(null);
    if (name) {
      forgetSaved(name);
    }
  }, [system, name]);
  const restored = useKeptConversation({ name, client, system, guards, transcript, activeGuard, setGuard, setTurns,
    running: { turns, busy }, reset });

  // Takes back the last turn when it failed before any text of its answer, so asking it again does not repeat it.
  // The tool cards it shows go with it, since the question asked again runs its tools again.
  const dropFailedTurn = useCallback(() => {
    setTurns((current) => {
      const last = current.at(-1);
      return last && !last.answer ? current.slice(0, -1) : current;
    });
    setFailure(null);
  }, []);

  return {
    turns, send, stop, reset, dropFailedTurn, busy, error: failure?.text ?? null, refusal: failure?.code ?? null,
    connected: state.status === 'connected',
    reads: (state.status === 'connected' ? state.reads : undefined) ?? UNKNOWN_READS,
    dictation: (state.status === 'connected' ? state.dictation : undefined) ?? null,
    linkAllowed: guard?.linkAllowed ?? NO_LINKS,
    // The page took back the conversation an earlier page kept under `persist`.
    restored,
  };
}
