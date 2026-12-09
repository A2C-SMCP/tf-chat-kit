import { DiagnosticStore, type ChatDiagnosticsOptions } from "./diagnostics.js";
import {
  safeDiagnosticError,
  type ChatDiagnosticRecord,
  type ChatErrorDiagnostic,
} from "@turingfocus/chat-protocol";
import {
  answerInteractionInputSchema,
  getTimelineItemKey,
  createConversationInputSchema,
  createGatewayDeadlineExceededError,
  deleteConversationInputSchema,
  getAskUserInteractionAnswerValidationError,
  isGatewayDeadlineExceeded,
  isChatLifecycleOperable,
  isGatewayOperationSupported,
  listConversationsInputSchema,
  renameConversationInputSchema,
  sendMessageInputSchema,
  sendTextInputSchema,
  type OutgoingMessage,
  type AnswerInteractionInput,
  type AnswerInteractionSuccess,
  type ChatError,
  type ChatErrorSource,
  type ChatGateway,
  type ChatSnapshot,
  type ChatUpdate,
  type Conversation,
  type ConversationPage,
  type CreateConversationInput,
  type DeleteConversationInput,
  type DeleteConversationSuccess,
  type GatewayRequestOptions,
  type GatewayResult,
  type GatewaySubscription,
  type InterruptRunInput,
  type InterruptRunSuccess,
  type ListConversationsInput,
  type LoadConversationInput,
  type RenameConversationInput,
  type SendTextInput,
  type SendTextSuccess,
  type SendMessageInput,
  type SendMessageSuccess,
} from "@turingfocus/chat-protocol";

import {
  createGatewayNotificationQueue,
  type GatewayNotification,
  type GatewayNotificationQueue,
} from "./gateway-notification-queue.js";
import { cloneImmutable, deepEqual } from "./immutable.js";
import {
  applySnapshotUpdate,
  applyRuntimeSnapshotError,
  createSnapshotState,
  rebaseSnapshotState,
  type SnapshotState,
  updateConversationId,
  updateSnapshotState,
} from "./snapshot-state.js";
import {
  SnapshotStore,
  type SnapshotListener,
  type SnapshotStateListener,
  type SnapshotSubscription,
} from "./snapshot-store.js";
import {
  createTimelineState,
  getTimelineRecoveryKeys,
  mergeHistoryTimeline,
  retainProvisionalTimeline,
} from "./timeline.js";
import {
  ConversationCache,
  type ConversationCacheOptions,
  type ConversationCacheState,
  type CacheEntry,
} from "./conversation-cache.js";
import { cachedDisplaySnapshot } from "./cache-record.js";
import {
  areComposerLongTextsValid,
  emptyComposerDraft,
  rebaseComposerLongTexts,
  resolveComposerDraftText,
  type ComposerDraft,
  type ComposerDraftListener,
  type SetComposerDraftInput,
} from "./composer-draft.js";

export interface ChatClientOptions {
  readonly diagnostics?: ChatDiagnosticsOptions | undefined;
  /** Instance-local memory caching is enabled by default; false preserves uncached loading. */
  readonly cache?: ConversationCacheOptions | false;
  /** The instance-owned transport port. ChatClient disposes it on shutdown. */
  readonly gateway: ChatGateway;
  /** Receives isolated listener and best-effort subscription cleanup failures. */
  readonly onUnhandledError?:
    ((failure: ChatClientUnhandledError) => void) | undefined;
}

export type ChatClientUnhandledErrorSource =
  "listener" | "subscription-cleanup";

export interface ChatClientUnhandledError {
  readonly cause: unknown;
  readonly conversationId?: string | undefined;
  readonly source: ChatClientUnhandledErrorSource;
}

export type ChatSnapshotListener = SnapshotListener;
export type ChatSnapshotStateListener = SnapshotStateListener;
export type ChatClientSubscription = SnapshotSubscription;

interface PendingHandoff {
  readonly baseline: SnapshotState;
  readonly conversationId: string;
  readonly enqueue: GatewayNotificationQueue["enqueue"];
  readonly requestId: number;
  readonly sourceGeneration: number;
}

interface StructuredGatewayErrorMarker {
  readonly error: ChatError;
  readonly generation: number;
}

const outgoingFailureStatus = (error: ChatError): "failed" | "unknown" => {
  const diagnostic = error.diagnostic;
  if (diagnostic?.outcome === "not-started") return "failed";
  const status = diagnostic?.httpStatus;
  if (status !== undefined && status >= 400) return "failed";
  if (status !== undefined && status >= 200 && status < 300) {
    // An unreadable success receipt cannot prove the Server rejected the send.
    return "unknown";
  }
  return ["network", "timeout", "unknown"].includes(error.code)
    ? "unknown"
    : "failed";
};

const hasNoActiveRun = (snapshot: ChatSnapshot): boolean =>
  !snapshot.runStatusUnavailable && snapshot.run === null;

const isConversationAccessFailure = (error: ChatError): boolean =>
  error.code === "authentication" ||
  error.code === "authorization" ||
  error.code === "not-found";

const runtimeFailure = <T>(
  code: ChatError["code"],
  message: string,
  conversationId?: string,
): GatewayResult<T> => ({
  ok: false,
  error: cloneImmutable({
    code,
    message,
    retryable: false,
    ...(conversationId === undefined ? {} : { conversationId }),
  }),
});

interface InteractionIdentity {
  readonly requestId: string;
  readonly revision: string;
}

const MAX_RETIRED_INTERACTION_IDENTITIES = 256;

const interactionIdentityKey = ({
  requestId,
  revision,
}: InteractionIdentity): string =>
  `${requestId.length}:${requestId}:${revision.length}:${revision}`;

const interactionAnswerInFlightKey = (
  conversationEpoch: number,
  conversationId: string,
  identity: InteractionIdentity,
): string =>
  `${conversationEpoch}:${conversationId.length}:${conversationId}:${interactionIdentityKey(identity)}`;

const hasSameInteractionIdentity = (
  left: InteractionIdentity | undefined,
  right: InteractionIdentity | undefined,
): boolean => {
  if (left === undefined || right === undefined) return left === right;
  return left.requestId === right.requestId && left.revision === right.revision;
};

const retiredInteractionError = (conversationId: string): ChatError =>
  cloneImmutable({
    code: "conflict",
    conversationId,
    message: "A retired interaction revision cannot become pending again",
    retryable: false,
  });

const runCleanup = async (
  cleanup: () => unknown,
  onError: (error: unknown) => void,
): Promise<void> => {
  try {
    await cleanup();
  } catch (error) {
    onError(error);
  }
};

/**
 * Headless, instance-scoped owner of normalized chat state and commands.
 * Each instance owns exactly one injected Gateway and its subscriptions.
 */
export class ChatClient {
  readonly #gateway: ChatGateway;
  readonly #diagnostics: DiagnosticStore;
  readonly #cache: ConversationCache | undefined;
  readonly #cacheListeners = new Set<() => void>();
  #cacheRequestId = 0;
  #cacheReadOnly = false;
  #cacheWriteScheduled = false;
  #clearedSnapshot: ChatSnapshot | null = null;
  #cacheState: ConversationCacheState = Object.freeze({
    status: "idle",
    source: "none",
    freshness: "miss",
    unavailableAttachments: 0,
    storageError: false,
  });
  readonly #onUnhandledError:
    ((failure: ChatClientUnhandledError) => void) | undefined;
  readonly #snapshotStore: SnapshotStore;
  #disposed = false;
  #disposePromise: Promise<void> | undefined;
  #errorSequence = 0;
  #conversationEpoch = 0;
  #generation = 0;
  #gatewaySubscription: GatewaySubscription | undefined;
  readonly #interactionAnswersInFlight = new Set<string>();
  readonly #composerDrafts = new Map<string, ComposerDraft>();
  readonly #composerListeners = new Set<ComposerDraftListener>();
  readonly #composerSendsInFlight = new Map<
    string,
    Promise<GatewayResult<SendMessageSuccess>>
  >();
  readonly #messageSendsInFlight = new Map<
    string,
    Promise<GatewayResult<SendMessageSuccess>>
  >();
  readonly #retiredInteractionIdentities = new Set<string>();
  readonly #supersededInteractionAnswers = new Set<string>();
  #historyRequestId = 0;
  #loadRequestId = 0;
  #structuredGatewayErrorMarker: StructuredGatewayErrorMarker | undefined;
  #pendingLoadConversationId: string | undefined;
  #pendingLoadConversationOverride: Conversation | undefined;
  #pendingLoadRequestId: number | undefined;
  #pendingHandoff: PendingHandoff | undefined;
  readonly #pendingSends = new Map<string, number>();
  readonly #outgoing = new Map<string, OutgoingMessage>();
  #outgoingSequence = 0;
  #provisionalRecovery:
    | {
        readonly conversationId: string;
        readonly generation: number;
        readonly baseline: SnapshotState["timeline"];
        readonly seen: Set<string>;
      }
    | undefined;

  constructor(options: ChatClientOptions) {
    this.#gateway = options.gateway;
    this.#diagnostics = new DiagnosticStore(options.diagnostics);
    this.#cache =
      options.cache === false
        ? undefined
        : new ConversationCache(
            {
              ...options.cache,
              onEvent: (event) => {
                if (
                  event.kind === "storage-error" ||
                  event.kind === "invalid-record" ||
                  event.kind === "write-conflict"
                ) {
                  this.recordDiagnostic(
                    {
                      code: "unknown",
                      message: "Cache storage failed",
                      conversationId: event.conversationId,
                      retryable: false,
                      diagnostic: {
                        operation: "cacheStorage",
                        phase: "storage",
                        reasonCode: event.kind,
                      },
                    },
                    "runtime",
                  );
                }
                if (
                  event.kind === "storage-error" ||
                  event.kind === "invalid-record" ||
                  event.kind === "write-conflict"
                )
                  this.#setCacheState({
                    ...this.#cacheState,
                    storageError: true,
                  });
                if (options.cache) options.cache.onEvent?.(event);
              },
            },
            (id) => {
              if (this.getSnapshot()?.conversation.id !== id)
                this.#discardComposerDraft(id);
            },
          );
    if (this.#cache === undefined)
      this.#cacheState = Object.freeze({
        ...this.#cacheState,
        status: "disabled",
      });
    this.#onUnhandledError = options.onUnhandledError;
    this.#snapshotStore = new SnapshotStore({
      onListenerError: (cause) => {
        this.#reportUnhandledError({ cause, source: "listener" });
      },
    });
    this.#snapshotStore.subscribe((snapshot) =>
      this.#recordSnapshotDiagnostics(snapshot),
    );
    if (options.cache !== false && options.cache?.storage !== undefined) {
      this.#snapshotStore.subscribe(() => this.#scheduleCacheWrite());
    }
  }

  #snapshotDiagnosticSlots:
    | {
        conversationId: string;
        legacy?: string | undefined;
        run?: string | undefined;
      }
    | undefined;
  #recordSnapshotDiagnostics(snapshot: ChatSnapshot): void {
    const conversationId = snapshot.conversation.id;
    const previous =
      this.#snapshotDiagnosticSlots?.conversationId === conversationId
        ? this.#snapshotDiagnosticSlots
        : undefined;
    const ensure = (error: ChatError, id: string, runId?: string) => {
      if (
        this.#diagnostics
          .read()
          .some(
            (record) =>
              record.id === id &&
              !record.resolved &&
              (record.conversationId === conversationId ||
                record.scope.kind === "global"),
          )
      )
        return;
      this.#diagnostics.record(
        {
          ...error,
          conversationId,
          diagnostic: {
            ...error.diagnostic,
            errorId: id,
            runId: error.diagnostic?.runId ?? runId,
            generation:
              error.diagnostic?.generation ?? snapshot.lifecycle?.generation,
          },
        },
        "domain",
        { kind: "conversation", id: conversationId },
        id,
      );
    };
    for (const occurrence of snapshot.activeErrors ?? []) {
      if (
        this.#diagnostics
          .read()
          .some(
            (record) =>
              (record.id === occurrence.id ||
                record.id === occurrence.error.diagnostic?.errorId) &&
              (record.conversationId === conversationId ||
                record.scope.kind === "global"),
          )
      )
        continue;
      this.#diagnostics.record(
        {
          ...occurrence.error,
          conversationId:
            occurrence.scope.kind === "global" ? undefined : conversationId,
          diagnostic: {
            ...occurrence.error.diagnostic,
            errorId: occurrence.id,
            generation: occurrence.generation,
          },
        },
        occurrence.source,
        occurrence.scope,
        occurrence.id,
      );
    }
    const legacy =
      snapshot.activeErrors === undefined && snapshot.error
        ? (snapshot.error.diagnostic?.errorId ??
          previous?.legacy ??
          this.#diagnostics.nextId())
        : undefined;
    const run = snapshot.run?.error
      ? (snapshot.run.error.diagnostic?.errorId ?? `run:${snapshot.run.id}`)
      : undefined;
    if (legacy && snapshot.error) ensure(snapshot.error, legacy);
    if (run && snapshot.run?.error)
      ensure(snapshot.run.error, run, snapshot.run.id);
    if (previous?.legacy && previous.legacy !== legacy)
      this.#diagnostics.resolve(previous.legacy, conversationId);
    if (previous?.run && previous.run !== run)
      this.#diagnostics.resolve(previous.run, conversationId);
    this.#snapshotDiagnosticSlots = { conversationId, legacy, run };
  }

  getDiagnostics(conversationId?: string): readonly ChatDiagnosticRecord[] {
    return this.#diagnostics.read(conversationId);
  }
  subscribeDiagnostics(listener: () => void): { dispose(): void } {
    return { dispose: this.#diagnostics.subscribe(listener) };
  }
  /** Records a standard local operation failure, never arbitrary log data. */
  recordDiagnostic(
    error: ChatError,
    source: ChatErrorSource = "command",
  ): ChatError {
    const errorId = error.diagnostic?.errorId ?? this.#diagnostics.nextId();
    const safe = safeDiagnosticError({
      ...error,
      diagnostic: { ...error.diagnostic, errorId },
    });
    this.#diagnostics.record(
      safe,
      source,
      safe.conversationId === undefined
        ? { kind: "global" }
        : { kind: "conversation", id: safe.conversationId },
      errorId,
    );
    return safe;
  }
  /** Dismiss a local observation without retrying or cancelling the server command. */
  dismissOutgoingMessage(id: string): void {
    if (this.#disposed || this.#outgoing.get(id)?.status === "sending") return;
    if (this.#outgoing.delete(id)) this.#publishOutgoing();
  }

  #publishOutgoing(): void {
    const state = this.#snapshotStore.latestState();
    if (state !== null && !this.#disposed) this.#commitSnapshot(state);
  }

  #commitSnapshot(next: SnapshotState): void {
    const previous = this.#snapshotStore.latestState();
    if (
      previous !== null &&
      previous.snapshot.conversation.id !== next.snapshot.conversation.id
    )
      this.#outgoing.clear();
    if (
      this.#outgoing.size === 0 &&
      next.snapshot.outgoingMessages === undefined
    ) {
      this.#snapshotStore.commit(next);
      return;
    }
    const receivedIds = new Set(
      next.timeline.items.flatMap((item) =>
        item.kind === "message" &&
        item.role === "user" &&
        item.serverMessageId !== undefined &&
        item.provenance?.source !== "cache"
          ? [item.serverMessageId]
          : [],
      ),
    );
    for (const [id, message] of this.#outgoing) {
      if (
        message.conversationId !== next.snapshot.conversation.id ||
        (message.serverMessageId !== undefined &&
          receivedIds.has(message.serverMessageId))
      )
        this.#outgoing.delete(id);
    }
    const messages = [...this.#outgoing.values()];
    if (messages.length > 0) {
      const current = previous?.snapshot.outgoingMessages;
      next = updateSnapshotState(next, {
        outgoingMessages: deepEqual(current, messages)
          ? current
          : cloneImmutable(messages),
      });
    } else if (next.snapshot.outgoingMessages !== undefined) {
      const snapshot = { ...next.snapshot };
      delete snapshot.outgoingMessages;
      next = { ...next, snapshot: Object.freeze(snapshot) };
    }
    this.#snapshotStore.commit(next);
  }

  async #sendOutgoing(
    operation: "sendText" | "sendMessage",
    input: SendMessageInput,
    action: () => Promise<GatewayResult<SendTextSuccess>>,
  ): Promise<GatewayResult<SendTextSuccess>> {
    const epoch = this.#conversationEpoch;
    const id = `outgoing:${++this.#outgoingSequence}`;
    const message: OutgoingMessage = {
      id,
      conversationId: input.conversationId,
      text: input.text ?? "",
      attachmentCount: input.attachments?.length ?? 0,
      status: "sending",
    };
    this.#outgoing.set(id, message);
    this.#publishOutgoing();
    // Publication can synchronously trigger navigation or dispose in a host listener.
    if (
      this.#disposed ||
      epoch !== this.#conversationEpoch ||
      this.getSnapshot()?.conversation.id !== input.conversationId
    )
      return runtimeFailure(
        "conflict",
        "Send was superseded before dispatch",
        input.conversationId,
      );
    const result = await this.#observeOperation(
      operation,
      input.conversationId,
      action,
    );
    if (
      !this.#disposed &&
      epoch === this.#conversationEpoch &&
      this.getSnapshot()?.conversation.id === input.conversationId &&
      this.#outgoing.has(id)
    ) {
      if (result.ok && result.value.serverMessageId === undefined) {
        // Legacy gateways keep the existing realtime/provisional display behavior.
        this.#outgoing.delete(id);
      } else {
        this.#outgoing.set(id, {
          ...message,
          status: result.ok ? "accepted" : outgoingFailureStatus(result.error),
          ...(result.ok
            ? { serverMessageId: result.value.serverMessageId }
            : {}),
        });
      }
      this.#publishOutgoing();
    }
    return result;
  }

  async #observeOperation<T>(
    operation: string,
    conversationId: string,
    action: () => Promise<GatewayResult<T>>,
  ): Promise<GatewayResult<T>> {
    const operationId = this.#diagnostics.nextId();
    const lifecycle =
      this.getSnapshot()?.conversation.id === conversationId
        ? this.getSnapshot()?.lifecycle
        : undefined;
    const context: ChatErrorDiagnostic = {
      operation,
      operationId,
      runId:
        this.getSnapshot()?.conversation.id === conversationId
          ? this.getSnapshot()?.run?.id
          : undefined,
      generation: lifecycle?.generation,
      reconnectAttempt: lifecycle?.reconnectAttempt,
      recoveryComplete: lifecycle?.recovery?.complete,
      recoveryAssurance: lifecycle?.recovery?.assurance,
    };
    let result: GatewayResult<T>;
    const sending = operation === "sendText" || operation === "sendMessage";
    if (sending)
      this.#pendingSends.set(
        conversationId,
        (this.#pendingSends.get(conversationId) ?? 0) + 1,
      );
    try {
      result = await action();
    } catch {
      result = {
        ok: false,
        error: {
          code: "unknown",
          message: "Chat operation failed unexpectedly",
          retryable: false,
        },
      };
    } finally {
      if (sending) {
        const remaining = (this.#pendingSends.get(conversationId) ?? 1) - 1;
        if (remaining > 0) this.#pendingSends.set(conversationId, remaining);
        else this.#pendingSends.delete(conversationId);
      }
    }
    if (result.ok) {
      if (operation === "loadConversation" || operation === "subscribe") {
        for (const record of this.#diagnostics.read(conversationId)) {
          if (record.error.diagnostic?.operation === operation)
            this.#diagnostics.resolve(record.id, conversationId);
        }
      }
      return result;
    }
    const error: ChatError = {
      ...result.error,
      conversationId,
      diagnostic: {
        ...context,
        ...result.error.diagnostic,
        operation,
        operationId,
        errorId: operationId,
        outcome:
          result.error.diagnostic?.outcome ??
          (result.error.code === "timeout" &&
          (operation === "sendText" || operation === "sendMessage")
            ? "unknown"
            : "failed"),
      },
    };
    this.#diagnostics.record(
      error,
      operation === "subscribe" ? "subscription" : "command",
      { kind: "command", id: operationId },
      operationId,
    );
    return { ok: false, error };
  }

  getCacheState(): ConversationCacheState {
    return this.#cacheState;
  }

  subscribeCacheState(listener: () => void): ChatClientSubscription {
    const isDisposed = (): boolean => this.#disposed;
    let closed = this.#disposed;
    if (!closed) this.#cacheListeners.add(listener);
    return {
      get closed() {
        return closed || isDisposed();
      },
      dispose: () => {
        closed = true;
        this.#cacheListeners.delete(listener);
      },
    };
  }

  async clearConversationCache(
    conversationId: string,
    options: GatewayRequestOptions,
  ): Promise<void> {
    if (this.#disposed) return;
    if (this.#cacheState.conversationId === conversationId)
      this.cancelPendingConversationLoad();
    if (this.getSnapshot()?.conversation.id === conversationId)
      this.#clearedSnapshot = this.getSnapshot();
    this.#discardComposerDraft(conversationId);
    const clearing = this.#cache?.clear(conversationId, options);
    if (this.getSnapshot()?.conversation.id === conversationId)
      this.#clearCachedView();
    if (this.#cacheState.conversationId === conversationId)
      this.#setCacheState({
        ...this.#cacheState,
        source: "none",
        freshness: "miss",
      });
    await clearing;
  }

  async clearCache(options: GatewayRequestOptions): Promise<void> {
    if (this.#disposed) return;
    this.cancelPendingConversationLoad();
    this.#clearedSnapshot = this.getSnapshot();
    for (const id of [...this.#composerDrafts.keys()])
      this.#discardComposerDraft(id);
    const clearing = this.#cache?.clear(undefined, options);
    this.#clearCachedView();
    this.#setCacheState({
      status: this.#cache === undefined ? "disabled" : "idle",
      source: "none",
      freshness: "miss",
      unavailableAttachments: 0,
      storageError: this.#cache?.storageError ?? false,
    });
    await clearing;
  }

  #clearCachedView(): void {
    const snapshot = this.getSnapshot();
    if (!this.#cacheReadOnly || snapshot === null) return;
    // Clearing local content does not delete the server conversation or selection.
    this.#commitSnapshot(
      createSnapshotState(
        cachedDisplaySnapshot({
          ...snapshot,
          timeline: [],
          pageInfo: { hasPreviousPage: false },
        }),
      ),
    );
  }

  async flushCache(options: GatewayRequestOptions): Promise<void> {
    this.#captureCache(options);
    await this.#cache?.flush();
  }

  #captureCache(options: GatewayRequestOptions): void {
    const snapshot = this.getSnapshot();
    if (
      this.#disposed ||
      this.#cacheReadOnly ||
      snapshot === null ||
      snapshot === this.#clearedSnapshot
    )
      return;
    this.#cache?.put(
      snapshot,
      this.getComposerDraft(snapshot.conversation.id),
      options,
    );
  }

  #scheduleCacheWrite(): void {
    if (this.#cacheWriteScheduled || this.#disposed || this.#cacheReadOnly)
      return;
    this.#cacheWriteScheduled = true;
    void Promise.resolve().then(() => {
      this.#cacheWriteScheduled = false;
      this.#captureCache({ deadlineAt: Date.now() + 5000 });
    });
  }

  #setCacheState(state: ConversationCacheState): void {
    if (this.#disposed || this.#cache === undefined) return;
    this.#cacheState = Object.freeze(state);
    for (const listener of this.#cacheListeners) {
      try {
        listener();
      } catch (cause) {
        this.#reportUnhandledError({ cause, source: "listener" });
      }
    }
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  getSnapshot(): ChatSnapshot | null {
    return this.#snapshotStore.getSnapshot();
  }

  subscribe(listener: ChatSnapshotListener): ChatClientSubscription {
    return this.#snapshotStore.subscribe(listener);
  }

  /** Subscribes to active snapshot state, including `null` after deletion. */
  subscribeState(listener: ChatSnapshotStateListener): ChatClientSubscription {
    return this.#snapshotStore.subscribeState(listener);
  }

  getComposerDraft(conversationId: string): ComposerDraft {
    const existing = this.#composerDrafts.get(conversationId);
    if (existing !== undefined) return existing;
    const empty = emptyComposerDraft(conversationId);
    if (!this.#disposed) this.#composerDrafts.set(conversationId, empty);
    return empty;
  }

  #discardComposerDraft(conversationId: string): void {
    this.#composerDrafts.delete(conversationId);
    const empty = emptyComposerDraft(conversationId);
    for (const listener of this.#composerListeners) {
      try {
        listener(empty);
      } catch (cause) {
        this.#reportUnhandledError({ cause, source: "listener" });
      }
    }
  }

  setComposerDraft(input: SetComposerDraftInput): ComposerDraft {
    if (this.#disposed) return this.getComposerDraft(input.conversationId);
    const current = this.getComposerDraft(input.conversationId);
    const nextText = input.text ?? current.text;
    const nextLongTexts =
      input.longTexts ??
      rebaseComposerLongTexts(current.text, nextText, current.longTexts);
    if (!areComposerLongTextsValid(nextText, nextLongTexts)) {
      throw new TypeError("Composer long-text anchors are invalid");
    }
    const next = cloneImmutable({
      conversationId: input.conversationId,
      text: nextText,
      attachments: input.attachments ?? current.attachments,
      longTexts: nextLongTexts,
      revision: current.revision + 1,
    });
    this.#composerDrafts.set(input.conversationId, next);
    this.#cache?.updateDraft(
      input.conversationId,
      next,
      {
        deadlineAt: Date.now() + 5000,
      },
      input.attachments === undefined,
    );
    this.#scheduleCacheWrite();
    for (const listener of this.#composerListeners) {
      try {
        listener(next);
      } catch (cause) {
        this.#reportUnhandledError({ cause, source: "listener" });
      }
    }
    return next;
  }

  subscribeComposerDraft(
    listener: ComposerDraftListener,
  ): ChatClientSubscription {
    if (this.#disposed) return { closed: true, dispose: () => undefined };
    this.#composerListeners.add(listener);
    let active = true;
    return {
      get closed() {
        return !active;
      },
      dispose: () => {
        if (!active) return;
        active = false;
        this.#composerListeners.delete(listener);
      },
    };
  }

  async sendComposerDraft(
    input: GatewayRequestOptions & {
      readonly conversationId: string;
      readonly clientMessageId?: string | undefined;
    },
  ): Promise<GatewayResult<SendMessageSuccess>> {
    const inFlightKey =
      input.clientMessageId === undefined
        ? undefined
        : `${input.conversationId.length}:${input.conversationId}:${input.clientMessageId}`;
    if (inFlightKey !== undefined) {
      const existing = this.#composerSendsInFlight.get(inFlightKey);
      if (existing !== undefined) return existing;
    }
    const draft = this.getComposerDraft(input.conversationId);
    const operation = (async (): Promise<GatewayResult<SendMessageSuccess>> => {
      const result = await this.sendMessage({
        conversationId: input.conversationId,
        deadlineAt: input.deadlineAt,
        text: resolveComposerDraftText(draft),
        attachments: draft.attachments,
        ...(input.clientMessageId === undefined
          ? {}
          : { clientMessageId: input.clientMessageId }),
      });
      if (result.ok && this.getComposerDraft(input.conversationId) === draft) {
        this.setComposerDraft({
          conversationId: input.conversationId,
          text: "",
          attachments: [],
          longTexts: [],
        });
      }
      return result;
    })();
    if (inFlightKey !== undefined) {
      this.#composerSendsInFlight.set(inFlightKey, operation);
      const clearInFlight = (): void => {
        if (this.#composerSendsInFlight.get(inFlightKey) === operation) {
          this.#composerSendsInFlight.delete(inFlightKey);
        }
      };
      void operation.then(clearInFlight, clearInFlight);
    }
    return operation;
  }

  /**
   * Retires the current top-level conversation load without changing an
   * already committed snapshot. Once a snapshot commits, this is a no-op and
   * that load completes successfully while transport cleanup settles.
   */
  cancelPendingConversationLoad(): void {
    this.#cacheRequestId += 1;
    if (this.#disposed || this.#pendingLoadRequestId === undefined) return;
    this.#loadRequestId += 1;
    this.#pendingLoadConversationId = undefined;
    this.#pendingLoadConversationOverride = undefined;
    this.#pendingLoadRequestId = undefined;
    this.#pendingHandoff = undefined;
  }

  async listConversations(
    input: ListConversationsInput,
  ): Promise<GatewayResult<ConversationPage>> {
    const parsed = listConversationsInputSchema.safeParse(input);
    if (!parsed.success) {
      return runtimeFailure("validation", "Conversation list input is invalid");
    }
    if (this.#disposed) {
      return runtimeFailure("conflict", "ChatClient has already been disposed");
    }
    if (isGatewayDeadlineExceeded(parsed.data)) {
      return { ok: false, error: createGatewayDeadlineExceededError() };
    }

    const result = await this.#gateway.listConversations(parsed.data);
    return this.#disposed
      ? runtimeFailure("conflict", "Conversation listing was superseded")
      : result;
  }

  async createConversation(
    input: CreateConversationInput,
  ): Promise<GatewayResult<Conversation>> {
    const parsed = createConversationInputSchema.safeParse(input);
    if (!parsed.success) {
      return runtimeFailure(
        "validation",
        "Conversation creation input is invalid",
      );
    }
    if (this.#disposed) {
      return runtimeFailure("conflict", "ChatClient has already been disposed");
    }
    if (isGatewayDeadlineExceeded(parsed.data)) {
      return { ok: false, error: createGatewayDeadlineExceededError() };
    }
    if (this.#gateway.createConversation === undefined) {
      return runtimeFailure(
        "unsupported",
        "Conversation creation is unavailable",
      );
    }

    const result = await this.#gateway.createConversation(parsed.data);
    return this.#disposed
      ? runtimeFailure("conflict", "Conversation creation was superseded")
      : result;
  }

  async renameConversation(
    input: RenameConversationInput,
  ): Promise<GatewayResult<Conversation>> {
    const parsed = renameConversationInputSchema.safeParse(input);
    if (!parsed.success) {
      return runtimeFailure(
        "validation",
        "Conversation rename input is invalid",
      );
    }
    if (this.#disposed) {
      return runtimeFailure("conflict", "ChatClient has already been disposed");
    }
    if (isGatewayDeadlineExceeded(parsed.data)) {
      return {
        ok: false,
        error: createGatewayDeadlineExceededError(parsed.data.conversationId),
      };
    }
    if (this.#gateway.renameConversation === undefined) {
      return runtimeFailure(
        "unsupported",
        "Conversation rename is unavailable",
        parsed.data.conversationId,
      );
    }

    const result = await this.#gateway.renameConversation(parsed.data);
    if (this.#disposed) {
      return runtimeFailure(
        "conflict",
        "Conversation rename was superseded",
        parsed.data.conversationId,
      );
    }
    if (!result.ok) return result;
    if (result.value.id !== parsed.data.conversationId) {
      return runtimeFailure(
        "validation",
        "Gateway renamed a different conversation",
        parsed.data.conversationId,
      );
    }
    if (this.#pendingLoadConversationId === result.value.id) {
      this.#pendingLoadConversationOverride = cloneImmutable(result.value);
    }
    const current = this.#snapshotStore.latestState();
    if (current?.snapshot.conversation.id === result.value.id) {
      this.#commitSnapshot(
        updateSnapshotState(current, {
          conversation: cloneImmutable(result.value),
        }),
      );
    }
    return result;
  }

  async deleteConversation(
    input: DeleteConversationInput,
  ): Promise<GatewayResult<DeleteConversationSuccess>> {
    const parsed = deleteConversationInputSchema.safeParse(input);
    if (!parsed.success) {
      return runtimeFailure(
        "validation",
        "Conversation deletion input is invalid",
      );
    }
    if (this.#disposed) {
      return runtimeFailure("conflict", "ChatClient has already been disposed");
    }
    if (isGatewayDeadlineExceeded(parsed.data)) {
      return {
        ok: false,
        error: createGatewayDeadlineExceededError(parsed.data.conversationId),
      };
    }
    if (this.#gateway.deleteConversation === undefined) {
      return runtimeFailure(
        "unsupported",
        "Conversation deletion is unavailable",
        parsed.data.conversationId,
      );
    }

    const result = await this.#gateway.deleteConversation(parsed.data);
    if (this.#disposed) {
      return runtimeFailure(
        "conflict",
        "Conversation deletion was superseded",
        parsed.data.conversationId,
      );
    }
    if (
      result.ok &&
      result.value.deletedConversationId !== parsed.data.conversationId
    ) {
      return runtimeFailure(
        "validation",
        "Gateway deleted a different conversation",
        parsed.data.conversationId,
      );
    }
    const cacheClear = result.ok
      ? this.#cache
          ?.clear(parsed.data.conversationId, parsed.data)
          .catch(() => undefined)
      : undefined;
    if (result.ok) {
      if (this.#cacheState.conversationId === parsed.data.conversationId)
        this.#cacheRequestId += 1;
      this.#discardComposerDraft(parsed.data.conversationId);
      const sendKeyPrefix = `${parsed.data.conversationId.length}:${parsed.data.conversationId}:`;
      for (const key of this.#composerSendsInFlight.keys()) {
        if (key.startsWith(sendKeyPrefix))
          this.#composerSendsInFlight.delete(key);
      }
      for (const key of this.#messageSendsInFlight.keys()) {
        if (key.startsWith(sendKeyPrefix))
          this.#messageSendsInFlight.delete(key);
      }
    }
    if (
      result.ok &&
      this.#pendingLoadConversationId === parsed.data.conversationId
    ) {
      this.#loadRequestId += 1;
      this.#pendingLoadConversationId = undefined;
      this.#pendingLoadConversationOverride = undefined;
      this.#pendingLoadRequestId = undefined;
      this.#pendingHandoff = undefined;
    }
    if (
      result.ok &&
      this.#snapshotStore.state?.snapshot.conversation.id ===
        parsed.data.conversationId
    ) {
      const subscription = this.#gatewaySubscription;
      this.#gatewaySubscription = undefined;
      this.#conversationEpoch += 1;
      this.#generation += 1;
      this.#historyRequestId += 1;
      this.#loadRequestId += 1;
      this.#pendingLoadConversationId = undefined;
      this.#pendingLoadConversationOverride = undefined;
      this.#pendingLoadRequestId = undefined;
      this.#pendingHandoff = undefined;
      this.#structuredGatewayErrorMarker = undefined;
      this.#interactionAnswersInFlight.clear();
      this.#retiredInteractionIdentities.clear();
      this.#supersededInteractionAnswers.clear();
      this.#outgoing.clear();
      this.#snapshotStore.clear();
      await this.#runSubscriptionCleanup(
        () => subscription?.dispose(parsed.data),
        parsed.data.conversationId,
      );
    }
    await cacheClear;
    return result;
  }

  async loadConversation(
    input: LoadConversationInput,
  ): Promise<GatewayResult<ChatSnapshot>> {
    if (
      this.#cache === undefined ||
      input.previousCursor !== undefined ||
      this.#disposed
    )
      return this.#loadConversationFromGateway(input);
    if (isGatewayDeadlineExceeded(input))
      return {
        ok: false,
        error: createGatewayDeadlineExceededError(input.conversationId),
      };
    this.cancelPendingConversationLoad();
    const ticket = this.#cacheRequestId;
    const epoch = this.#cache.epochFor(input.conversationId);
    this.#captureCache(input);
    let entry = this.#cache.peek(input.conversationId);
    let source: ConversationCacheState["source"] =
      entry === undefined ? "none" : "memory";
    if (entry === undefined && this.#cache.hasStorage) {
      entry = await this.#cache.restore(input.conversationId, input);
      if (entry !== undefined) source = "storage";
    }
    if (
      this.#disposed ||
      ticket !== this.#cacheRequestId ||
      epoch !== this.#cache.epochFor(input.conversationId)
    )
      return runtimeFailure(
        "conflict",
        "Cached load was superseded",
        input.conversationId,
      );
    this.#setCacheState({
      conversationId: input.conversationId,
      status: "syncing",
      source,
      freshness:
        entry === undefined
          ? this.#cache.wasExpired(input.conversationId)
            ? "expired"
            : "miss"
          : this.#cache.freshness(entry.savedAt),
      ...(entry === undefined ? {} : { savedAt: entry.savedAt }),
      unavailableAttachments:
        (entry?.unavailableAttachments ?? 0) +
        (entry?.attachmentKeys?.length ?? 0),
      storageError: this.#cache.storageError,
    });
    if (
      this.#disposed ||
      ticket !== this.#cacheRequestId ||
      epoch !== this.#cache.epochFor(input.conversationId)
    )
      return runtimeFailure(
        "conflict",
        "Cached load was superseded",
        input.conversationId,
      );
    if (
      entry !== undefined &&
      (this.getSnapshot()?.conversation.id !== input.conversationId ||
        this.#cacheReadOnly)
    ) {
      const oldSubscription = this.#gatewaySubscription;
      this.#gatewaySubscription = undefined;
      this.#generation += 1;
      this.#conversationEpoch += 1;
      this.#historyRequestId += 1;
      this.#cacheReadOnly = true;
      this.#commitSnapshot(
        createSnapshotState(cachedDisplaySnapshot(entry.snapshot)),
      );
      void this.#runSubscriptionCleanup(
        () => oldSubscription?.dispose(input),
        input.conversationId,
      );
      if (
        ticket === this.#cacheRequestId &&
        epoch === this.#cache.epochFor(input.conversationId)
      )
        this.#restoreCachedDraft(entry, source, input, ticket);
    }
    if (
      this.#disposed ||
      ticket !== this.#cacheRequestId ||
      epoch !== this.#cache.epochFor(input.conversationId)
    )
      return runtimeFailure(
        "conflict",
        "Cached load was superseded",
        input.conversationId,
      );
    const result = await this.#loadConversationFromGateway(input);
    if (
      this.#disposed ||
      ticket !== this.#cacheRequestId ||
      epoch !== this.#cache.epochFor(input.conversationId)
    )
      return result;
    if (result.ok) {
      this.#cacheReadOnly = false;
      this.#captureCache(input);
      this.#setCacheState({
        ...this.#cacheState,
        status: "ready",
        freshness: "fresh",
        savedAt: this.#cache.now(),
        storageError: this.#cache.storageError,
      });
    } else {
      this.#setCacheState({
        ...this.#cacheState,
        status: "error",
        storageError: this.#cache.storageError,
      });
      if (
        result.error.code === "not-found" ||
        result.error.code === "authorization" ||
        result.error.code === "authentication"
      ) {
        await this.clearConversationCache(input.conversationId, input).catch(
          () => undefined,
        );
      }
    }
    return result;
  }

  #restoreCachedDraft(
    entry: CacheEntry,
    source: ConversationCacheState["source"],
    input: LoadConversationInput,
    ticket: number,
  ): void {
    const existing = this.#composerDrafts.get(input.conversationId);
    if (existing !== undefined && existing.revision > 0) return;
    const draft = this.setComposerDraft({
      conversationId: input.conversationId,
      text: entry.draft.text,
      longTexts: entry.draft.longTexts,
      ...(source === "memory" ? { attachments: entry.draft.attachments } : {}),
    });
    if (source !== "storage") return;
    const epoch = this.#cache!.epochFor(input.conversationId);
    this.#setCacheState({
      ...this.#cacheState,
      unavailableAttachments:
        (entry.attachmentKeys?.length ?? 0) +
        (entry.unavailableAttachments ?? 0),
    });
    void this.#cache!.restoreAttachments(entry, input).then((restored) => {
      if (
        this.#disposed ||
        epoch !== this.#cache!.epochFor(input.conversationId) ||
        this.getComposerDraft(input.conversationId).revision !== draft.revision
      )
        return;
      const validated = sendMessageInputSchema.safeParse({
        ...input,
        text: draft.text || " ",
        attachments: restored.attachments,
      });
      this.setComposerDraft({
        conversationId: input.conversationId,
        attachments: validated.success ? restored.attachments : [],
      });
      const unavailable =
        restored.unavailable +
        (validated.success ? 0 : restored.attachments.length);
      this.#cache!.setUnavailableAttachments(
        input.conversationId,
        unavailable,
        input,
      );
      if (ticket === this.#cacheRequestId)
        this.#setCacheState({
          ...this.#cacheState,
          unavailableAttachments: unavailable,
        });
    });
  }

  async #loadConversationFromGateway(
    input: LoadConversationInput,
  ): Promise<GatewayResult<ChatSnapshot>> {
    if (this.#disposed) {
      return runtimeFailure(
        "conflict",
        "ChatClient has already been disposed",
        input.conversationId,
      );
    }
    if (input.previousCursor !== undefined) return this.#loadHistory(input);

    const requestId = ++this.#loadRequestId;
    if (this.#disposed) {
      return runtimeFailure(
        "conflict",
        "Conversation load was superseded",
        input.conversationId,
      );
    }
    this.#pendingLoadConversationId = input.conversationId;
    this.#pendingLoadConversationOverride = undefined;
    this.#pendingLoadRequestId = requestId;

    const notificationQueue = createGatewayNotificationQueue(
      (notification, generation) => {
        if (notification.kind === "update") {
          this.#applyGatewayUpdate(notification.update, generation);
        } else {
          this.#applyGatewayError(notification.error, generation);
        }
      },
    );
    const baseline = this.#snapshotStore.state;
    if (
      !this.#cacheReadOnly &&
      baseline?.snapshot.conversation.id === input.conversationId
    ) {
      this.#pendingHandoff = {
        baseline,
        conversationId: input.conversationId,
        enqueue: notificationQueue.enqueue,
        requestId,
        sourceGeneration: this.#generation,
      };
    }
    // Register the observer before loading the snapshot so notifications that
    // occur at the snapshot boundary are buffered instead of being lost.
    const subscribed = await this.#observeOperation(
      "subscribe",
      input.conversationId,
      () => this.#subscribeGateway(input, notificationQueue),
    );
    if (this.#disposed || requestId !== this.#loadRequestId) {
      this.#clearPendingLoad(requestId);
      await this.#discardGatewaySubscription(subscribed, input);
      return runtimeFailure(
        "conflict",
        "Conversation load was superseded",
        input.conversationId,
      );
    }

    const refreshesUnknownStatus =
      baseline?.snapshot.runStatusUnavailable === true &&
      baseline.snapshot.conversation.id === input.conversationId;
    const subscriptionRejected =
      !subscribed.ok &&
      (isConversationAccessFailure(subscribed.error) ||
        subscribed.error.diagnostic?.reasonCode === "join-rejected");
    const activeAtPreflight = this.#snapshotStore.state;
    if (
      activeAtPreflight?.snapshot.conversation.id === input.conversationId &&
      activeAtPreflight.snapshot.capabilities.liveUpdates &&
      (refreshesUnknownStatus ||
        activeAtPreflight.snapshot.runStatusUnavailable) &&
      subscriptionRejected
    ) {
      this.#clearPendingLoad(requestId);
      await this.#terminateRejectedRunStatus(
        activeAtPreflight,
        subscribed.error,
        input,
      );
      return subscribed;
    }

    let loaded = await this.#observeOperation(
      "loadConversation",
      input.conversationId,
      () => this.#gateway.loadConversation(input),
    );
    if (loaded.ok && loaded.value.conversation.id === input.conversationId) {
      loaded = await this.#bridgeCachedHistory(input, loaded.value, requestId);
    }
    const accessResults =
      loaded.ok && !loaded.value.capabilities.liveUpdates
        ? [loaded]
        : [loaded, subscribed];
    const accessFailure = accessResults.find(
      (result): result is { readonly ok: false; readonly error: ChatError } =>
        !result.ok && isConversationAccessFailure(result.error),
    );
    const rejectedStatus =
      accessFailure ??
      (subscriptionRejected &&
      (!loaded.ok || loaded.value.capabilities.liveUpdates)
        ? subscribed
        : undefined);
    const active = this.#snapshotStore.state;
    if (
      rejectedStatus &&
      !this.#disposed &&
      requestId === this.#loadRequestId &&
      active?.snapshot.conversation.id === input.conversationId &&
      (refreshesUnknownStatus || active.snapshot.runStatusUnavailable)
    ) {
      this.#clearPendingLoad(requestId);
      await Promise.all([
        this.#terminateRejectedRunStatus(active, rejectedStatus.error, input),
        this.#discardGatewaySubscription(subscribed, input),
      ]);
      return rejectedStatus;
    }
    if (!loaded.ok) {
      this.#clearPendingLoad(requestId);
      await this.#discardGatewaySubscription(subscribed, input);
      if (this.#disposed || requestId !== this.#loadRequestId) {
        return runtimeFailure(
          "conflict",
          "Conversation load was superseded",
          input.conversationId,
        );
      }
      // Preserve explicit access failures. Otherwise a failed subscription
      // may have spent the shared deadline and caused the later read to time out.
      return accessFailure ?? (subscribed.ok ? loaded : subscribed);
    }
    if (this.#disposed || requestId !== this.#loadRequestId) {
      this.#clearPendingLoad(requestId);
      await this.#discardGatewaySubscription(subscribed, input);
      return runtimeFailure(
        "conflict",
        "Conversation load was superseded",
        input.conversationId,
      );
    }
    if (loaded.value.conversation.id !== input.conversationId) {
      this.#clearPendingLoad(requestId);
      await this.#discardGatewaySubscription(subscribed, input);
      return runtimeFailure(
        "validation",
        "Gateway returned a snapshot for a different conversation",
        input.conversationId,
      );
    }
    if (loaded.value.capabilities.liveUpdates && !subscribed.ok) {
      this.#clearPendingLoad(requestId);
      if (this.#disposed || requestId !== this.#loadRequestId) {
        return runtimeFailure(
          "conflict",
          "Conversation load was superseded",
          input.conversationId,
        );
      }
      return subscribed;
    }
    let subscriptionDiscarded = false;
    if (!loaded.value.capabilities.liveUpdates) {
      await this.#discardGatewaySubscription(subscribed, input);
      subscriptionDiscarded = true;
    }
    if (this.#disposed || requestId !== this.#loadRequestId) {
      this.#clearPendingLoad(requestId);
      if (!subscriptionDiscarded) {
        await this.#discardGatewaySubscription(subscribed, input);
      }
      return runtimeFailure(
        "conflict",
        "Conversation load was superseded",
        input.conversationId,
      );
    }

    const conversationOverride =
      this.#pendingLoadRequestId === requestId &&
      this.#pendingLoadConversationId === input.conversationId
        ? this.#pendingLoadConversationOverride
        : undefined;
    const cached = this.#cache?.peek(input.conversationId);
    const loadedWithHistory =
      this.#cache === undefined
        ? loaded.value
        : this.#cache.mergeHistory(
            loaded.value,
            cached?.snapshot,
            (this.#pendingSends.get(input.conversationId) ?? 0) === 0 &&
              hasNoActiveRun(loaded.value),
          );
    const retained =
      baseline?.snapshot.conversation.id === input.conversationId
        ? {
            ...loadedWithHistory,
            timeline: retainProvisionalTimeline(
              loadedWithHistory.timeline,
              baseline.timeline.items,
              (this.#pendingSends.get(input.conversationId) ?? 0) === 0 &&
                hasNoActiveRun(loaded.value),
            ),
          }
        : loadedWithHistory;
    const loadedState = createSnapshotState(
      conversationOverride === undefined
        ? retained
        : { ...retained, conversation: conversationOverride },
    );
    const currentState = this.#snapshotStore.state;
    const handoff = this.#pendingHandoff;
    let nextState =
      handoff?.requestId === requestId && currentState !== null
        ? rebaseSnapshotState(handoff.baseline, loadedState, currentState)
        : loadedState;
    if (
      currentState?.snapshot.conversation.id !==
      nextState.snapshot.conversation.id
    ) {
      this.#conversationEpoch += 1;
      this.#retiredInteractionIdentities.clear();
    } else if (currentState !== null) {
      nextState = this.#guardInteractionTransition(currentState, nextState);
    }
    if (this.#disposed || requestId !== this.#loadRequestId) {
      this.#clearPendingLoad(requestId);
      if (!subscriptionDiscarded)
        await this.#discardGatewaySubscription(subscribed, input);
      return runtimeFailure(
        "conflict",
        "Conversation load was superseded",
        input.conversationId,
      );
    }
    const previousSubscription = this.#gatewaySubscription;
    const generation = ++this.#generation;
    this.#provisionalRecovery = undefined;
    this.#historyRequestId += 1;
    this.#gatewaySubscription =
      loaded.value.capabilities.liveUpdates && subscribed.ok
        ? subscribed.value
        : undefined;
    this.#clearPendingLoad(requestId);
    this.#cacheReadOnly = false;
    this.#commitSnapshot(nextState);
    if (!this.#disposed) notificationQueue.activate(generation);
    const committedSnapshot =
      this.#snapshotStore.state?.snapshot ?? nextState.snapshot;
    await this.#runSubscriptionCleanup(
      () => previousSubscription?.dispose(input),
      input.conversationId,
    );
    return { ok: true, value: committedSnapshot };
  }

  async sendText(
    input: SendTextInput,
  ): Promise<GatewayResult<SendTextSuccess>> {
    const parsed = sendTextInputSchema.safeParse(input);
    if (!parsed.success)
      return runtimeFailure(
        "validation",
        "Message input is invalid",
        input.conversationId,
      );
    input = parsed.data;
    const state = this.#activeState(input.conversationId, {
      requiresRunStatus: true,
    });
    if (!state.ok) return state;
    if (!isGatewayOperationSupported(state.value.capabilities, "sendText")) {
      return runtimeFailure(
        "unsupported",
        "Text sending is unavailable",
        input.conversationId,
      );
    }

    const generation = this.#generation;
    const result = await this.#sendOutgoing("sendText", input, () =>
      this.#gateway.sendText(input),
    );
    if (!result.ok)
      this.#reportError(result.error, generation, "command", true);
    return result;
  }

  async sendMessage(
    input: SendMessageInput,
  ): Promise<GatewayResult<SendMessageSuccess>> {
    const parsed = sendMessageInputSchema.safeParse(input);
    if (!parsed.success) {
      return runtimeFailure(
        "validation",
        "Message input is invalid",
        typeof input.conversationId === "string"
          ? input.conversationId
          : undefined,
      );
    }
    const command = parsed.data;
    const attachments = command.attachments ?? [];
    if (attachments.length === 0) {
      return this.sendText({
        conversationId: command.conversationId,
        deadlineAt: command.deadlineAt,
        text: command.text ?? "",
        ...(command.clientMessageId === undefined
          ? {}
          : { clientMessageId: command.clientMessageId }),
      });
    }

    const state = this.#activeState(command.conversationId, {
      requiresRunStatus: true,
    });
    if (!state.ok) return state;
    if (
      !isGatewayOperationSupported(
        state.value.capabilities,
        "sendAttachments",
      ) ||
      this.#gateway.sendMessage === undefined
    ) {
      return runtimeFailure(
        "unsupported",
        "Attachment sending is unavailable",
        command.conversationId,
      );
    }

    const inFlightKey =
      command.clientMessageId === undefined
        ? undefined
        : `${command.conversationId.length}:${command.conversationId}:${command.clientMessageId}`;
    if (inFlightKey !== undefined) {
      const existing = this.#messageSendsInFlight.get(inFlightKey);
      if (existing !== undefined) return existing;
    }
    const generation = this.#generation;
    const operation = (async (): Promise<GatewayResult<SendMessageSuccess>> => {
      const result = await this.#sendOutgoing("sendMessage", command, () =>
        this.#gateway.sendMessage!(command),
      );
      if (!result.ok && !this.#disposed)
        this.#reportError(result.error, generation, "command", true);
      return result;
    })();
    if (inFlightKey !== undefined) {
      this.#messageSendsInFlight.set(inFlightKey, operation);
      const clearInFlight = (): void => {
        if (this.#messageSendsInFlight.get(inFlightKey) === operation) {
          this.#messageSendsInFlight.delete(inFlightKey);
        }
      };
      void operation.then(clearInFlight, clearInFlight);
    }
    return operation;
  }

  async answerInteraction(
    input: AnswerInteractionInput,
  ): Promise<GatewayResult<AnswerInteractionSuccess>> {
    const parsed = answerInteractionInputSchema.safeParse(input);
    if (!parsed.success) {
      return runtimeFailure(
        "validation",
        "Interaction answer input is invalid",
        typeof input.conversationId === "string"
          ? input.conversationId
          : undefined,
      );
    }
    const command = parsed.data;
    const state = this.#activeState(command.conversationId);
    if (!state.ok) return state;
    const pending = state.value.pendingInteraction;
    if (
      pending === undefined ||
      pending.requestId !== command.answer.requestId ||
      pending.revision !== command.answer.revision
    ) {
      return runtimeFailure(
        "conflict",
        "Interaction request is no longer pending",
        command.conversationId,
      );
    }
    const conversationEpoch = this.#conversationEpoch;
    const inFlightKey = interactionAnswerInFlightKey(
      conversationEpoch,
      command.conversationId,
      command.answer,
    );
    if (this.#interactionAnswersInFlight.has(inFlightKey)) {
      return runtimeFailure(
        "conflict",
        "Interaction request is already being answered",
        command.conversationId,
      );
    }
    if (
      !isGatewayOperationSupported(
        state.value.capabilities,
        "answerInteraction",
      ) ||
      this.#gateway.answerInteraction === undefined
    ) {
      return runtimeFailure(
        "unsupported",
        "Interaction answers are unavailable",
        command.conversationId,
      );
    }
    if (
      getAskUserInteractionAnswerValidationError(pending, command.answer) !==
      undefined
    ) {
      return runtimeFailure(
        "validation",
        "Interaction answers do not match the pending questions",
        command.conversationId,
      );
    }
    this.#interactionAnswersInFlight.add(inFlightKey);
    try {
      const result = await this.#observeOperation(
        "answerInteraction",
        command.conversationId,
        () => this.#gateway.answerInteraction!(command),
      );
      const current = this.#snapshotStore.state?.snapshot;
      const sameActiveConversation =
        !this.#disposed &&
        conversationEpoch === this.#conversationEpoch &&
        current?.conversation.id === command.conversationId;
      if (!sameActiveConversation) {
        return runtimeFailure(
          "conflict",
          "Interaction answer was superseded",
          command.conversationId,
        );
      }
      if (this.#supersededInteractionAnswers.has(inFlightKey)) {
        return runtimeFailure(
          "conflict",
          "Interaction answer was superseded",
          command.conversationId,
        );
      }
      const currentPending = current.pendingInteraction;
      if (
        currentPending !== undefined &&
        !hasSameInteractionIdentity(currentPending, pending)
      ) {
        return runtimeFailure(
          "conflict",
          "Interaction answer was superseded",
          command.conversationId,
        );
      }
      if (!result.ok) {
        if (hasSameInteractionIdentity(currentPending, pending)) {
          this.#reportError(result.error, this.#generation, "command", true);
        }
        return result;
      }
      if (
        result.value.requestId !== command.answer.requestId ||
        result.value.revision !== command.answer.revision
      ) {
        return runtimeFailure(
          "validation",
          "Gateway acknowledged a different interaction request",
          command.conversationId,
        );
      }
      const latest = this.#snapshotStore.latestState();
      if (
        latest !== null &&
        hasSameInteractionIdentity(latest.snapshot.pendingInteraction, pending)
      ) {
        this.#commitSnapshot(
          this.#guardInteractionTransition(
            latest,
            updateSnapshotState(latest, { pendingInteraction: undefined }),
          ),
        );
      }
      return result;
    } finally {
      this.#interactionAnswersInFlight.delete(inFlightKey);
      this.#supersededInteractionAnswers.delete(inFlightKey);
    }
  }

  async interrupt(
    input: InterruptRunInput,
  ): Promise<GatewayResult<InterruptRunSuccess>> {
    const state = this.#activeState(input.conversationId, {
      requiresRunStatus: true,
    });
    if (!state.ok) return state;
    const run = state.value.run;
    if (input.runId !== undefined && input.runId !== run?.id) {
      return runtimeFailure(
        "conflict",
        "Interrupt target is no longer the active run",
        input.conversationId,
      );
    }
    if (
      !isGatewayOperationSupported(state.value.capabilities, "interrupt", run)
    ) {
      return runtimeFailure(
        "unsupported",
        "The active run cannot be interrupted",
        input.conversationId,
      );
    }

    const generation = this.#generation;
    const runId = run!.id;
    // Bind "interrupt the current run" to the run observed above. Otherwise a
    // Gateway that resolves the omitted runId after an async boundary could
    // accidentally interrupt a replacement run.
    const result = await this.#observeOperation(
      "interrupt",
      input.conversationId,
      () =>
        this.#gateway.interrupt(
          input.runId === undefined ? { ...input, runId } : input,
        ),
    );
    if (
      !result.ok &&
      this.#snapshotStore.state?.snapshot.run?.id === runId &&
      this.#snapshotStore.state.snapshot.conversation.id ===
        input.conversationId
    ) {
      this.#reportError(result.error, generation, "command", true);
    }
    return result;
  }

  dispose(options: GatewayRequestOptions): Promise<void> {
    if (this.#disposePromise !== undefined) return this.#disposePromise;

    this.#captureCache(options);
    const cacheClosed = this.#cache?.close();
    this.#cacheListeners.clear();
    this.#cacheRequestId += 1;
    this.#disposed = true;
    this.#provisionalRecovery = undefined;
    this.#pendingSends.clear();
    this.#outgoing.clear();
    this.#diagnostics.dispose();
    this.#conversationEpoch += 1;
    this.#generation += 1;
    this.#historyRequestId += 1;
    this.#interactionAnswersInFlight.clear();
    this.#retiredInteractionIdentities.clear();
    this.#supersededInteractionAnswers.clear();
    this.#composerSendsInFlight.clear();
    this.#messageSendsInFlight.clear();
    this.#composerDrafts.clear();
    this.#composerListeners.clear();
    this.#loadRequestId += 1;
    this.#pendingLoadConversationId = undefined;
    this.#pendingLoadConversationOverride = undefined;
    this.#pendingLoadRequestId = undefined;
    this.#pendingHandoff = undefined;
    this.#snapshotStore.close();
    this.#snapshotDiagnosticSlots = undefined;
    const subscription = this.#gatewaySubscription;
    this.#gatewaySubscription = undefined;

    this.#disposePromise = Promise.allSettled([
      cacheClosed,
      Promise.resolve().then(() => subscription?.dispose(options)),
      Promise.resolve().then(() => this.#gateway.dispose(options)),
    ]).then((results) => {
      const failures = results.flatMap((result) =>
        result.status === "rejected" ? [result.reason] : [],
      );
      if (failures.length === 1) throw failures[0];
      if (failures.length > 1) {
        throw new AggregateError(
          failures,
          "ChatClient failed to dispose all owned resources",
        );
      }
    });
    return this.#disposePromise;
  }

  async #bridgeCachedHistory(
    input: LoadConversationInput,
    snapshot: ChatSnapshot,
    requestId: number,
  ): Promise<GatewayResult<ChatSnapshot>> {
    const cached = this.#cache?.peek(input.conversationId);
    if (cached === undefined || cached.snapshot.timeline.length === 0)
      return { ok: true, value: snapshot };
    // Null-ID projections cannot prove a durable overlap and must not force
    // pagination to chase an ID that the Server has never persisted.
    const keys = new Set(
      cached.snapshot.timeline
        .filter(
          (item) =>
            item.kind !== "message" || item.provenance?.kind !== "provisional",
        )
        .flatMap(getTimelineRecoveryKeys),
    );
    if (keys.size === 0) return { ok: true, value: snapshot };
    const cursors = new Set<string>();
    let current = snapshot;
    while (
      current.pageInfo.hasPreviousPage &&
      !current.timeline.some((item) =>
        getTimelineRecoveryKeys(item).some((key) => keys.has(key)),
      )
    ) {
      const cursor = current.pageInfo.previousCursor;
      if (this.#disposed || requestId !== this.#loadRequestId)
        return runtimeFailure(
          "conflict",
          "Cache synchronization was superseded",
          input.conversationId,
        );
      if (isGatewayDeadlineExceeded(input))
        return {
          ok: false,
          error: createGatewayDeadlineExceededError(input.conversationId),
        };
      if (cursor === undefined || cursors.has(cursor) || cursors.size >= 50)
        return runtimeFailure(
          "conflict",
          "Cache synchronization could not establish continuous history",
          input.conversationId,
        );
      cursors.add(cursor);
      const page = await this.#gateway.loadConversation({
        ...input,
        previousCursor: cursor,
      });
      if (!page.ok) return page;
      if (page.value.conversation.id !== input.conversationId)
        return runtimeFailure(
          "validation",
          "Gateway returned history for a different conversation",
          input.conversationId,
        );
      current = {
        ...current,
        timeline: mergeHistoryTimeline(
          createTimelineState(current.timeline),
          page.value.timeline,
        ).items,
        pageInfo: page.value.pageInfo,
      };
    }
    return { ok: true, value: current };
  }

  #terminateRejectedRunStatus(
    active: SnapshotState,
    error: ChatError,
    input: LoadConversationInput,
  ): Promise<void> {
    // Older subscription updates cannot restore access after a fresh
    // load has explicitly denied it.
    const oldSubscription = this.#gatewaySubscription;
    this.#gatewaySubscription = undefined;
    if (this.#pendingLoadConversationId === input.conversationId)
      this.cancelPendingConversationLoad();
    const generation = ++this.#generation;
    this.#historyRequestId += 1;
    this.#provisionalRecovery = undefined;
    const authentication = error.code === "authentication";
    const state = updateSnapshotState(active, {
      lifecycle: Object.freeze({
        status: authentication ? "auth-required" : "subscription-failed",
      }),
      run: null,
      runStatusUnavailable: true,
      pendingInteraction: undefined,
    });
    const errorId = `runtime:${generation}:load-access`;
    this.#commitSnapshot(
      applySnapshotUpdate(state, {
        kind: "error.reported",
        conversationId: input.conversationId,
        error: error,
        errorId,
        source: authentication ? "authentication" : "subscription",
        scope: { kind: "subscription", id: errorId },
        generation,
      }),
    );
    return this.#runSubscriptionCleanup(
      () => oldSubscription?.dispose(input),
      input.conversationId,
    );
  }

  async #loadHistory(
    input: LoadConversationInput,
  ): Promise<GatewayResult<ChatSnapshot>> {
    const active = this.#activeState(input.conversationId);
    if (!active.ok) return active;
    if (
      !isGatewayOperationSupported(active.value.capabilities, "loadHistory")
    ) {
      return runtimeFailure(
        "unsupported",
        "History loading is unavailable",
        input.conversationId,
      );
    }

    if (active.value.pageInfo.previousCursor !== input.previousCursor) {
      return runtimeFailure(
        "conflict",
        "History cursor is no longer current",
        input.conversationId,
      );
    }

    const generation = this.#generation;
    const requestId = ++this.#historyRequestId;
    const baselineCursor = active.value.pageInfo.previousCursor;
    const loaded = await this.#observeOperation(
      "loadHistory",
      input.conversationId,
      () => this.#gateway.loadConversation(input),
    );
    if (!loaded.ok) {
      if (
        this.#disposed ||
        generation !== this.#generation ||
        requestId !== this.#historyRequestId
      ) {
        return runtimeFailure(
          "conflict",
          "History load was superseded",
          input.conversationId,
        );
      }
      const current = this.#snapshotStore.state;
      if (
        current?.snapshot.conversation.id === input.conversationId &&
        (active.value.runStatusUnavailable ||
          current.snapshot.runStatusUnavailable) &&
        isConversationAccessFailure(loaded.error)
      ) {
        await this.#terminateRejectedRunStatus(current, loaded.error, input);
        return loaded;
      }
      if (current?.snapshot.pageInfo.previousCursor !== baselineCursor)
        return runtimeFailure(
          "conflict",
          "History load was superseded",
          input.conversationId,
        );
      this.#reportError(loaded.error, generation, "command", true);
      return loaded;
    }
    if (
      this.#disposed ||
      generation !== this.#generation ||
      requestId !== this.#historyRequestId ||
      this.#snapshotStore.state?.snapshot.pageInfo.previousCursor !==
        baselineCursor ||
      this.#snapshotStore.state?.snapshot.conversation.id !==
        input.conversationId
    ) {
      return runtimeFailure(
        "conflict",
        "History load was superseded",
        input.conversationId,
      );
    }
    if (loaded.value.conversation.id !== input.conversationId) {
      return runtimeFailure(
        "validation",
        "Gateway returned history for a different conversation",
        input.conversationId,
      );
    }

    const state = this.#snapshotStore.state!;
    const timeline = mergeHistoryTimeline(
      state.timeline,
      loaded.value.timeline,
      true,
    );
    const pageInfo = cloneImmutable(loaded.value.pageInfo);
    if (
      timeline !== state.timeline ||
      !deepEqual(pageInfo, state.snapshot.pageInfo)
    ) {
      this.#commitSnapshot(updateSnapshotState(state, { timeline, pageInfo }));
    }
    const committed = this.#snapshotStore.state;
    if (
      this.#disposed ||
      generation !== this.#generation ||
      requestId !== this.#historyRequestId ||
      committed === null ||
      committed.snapshot.conversation.id !== input.conversationId
    ) {
      return runtimeFailure(
        "conflict",
        "History load was superseded",
        input.conversationId,
      );
    }
    return { ok: true, value: committed.snapshot };
  }

  #activeState(
    conversationId: string,
    options?: { readonly requiresRunStatus: true },
  ): GatewayResult<ChatSnapshot> {
    if (this.#disposed) {
      return runtimeFailure(
        "conflict",
        "ChatClient has already been disposed",
        conversationId,
      );
    }
    if (
      this.#snapshotStore.state?.snapshot.conversation.id !== conversationId
    ) {
      return runtimeFailure(
        "conflict",
        "Conversation is not active in this ChatClient",
        conversationId,
      );
    }
    if (this.#cacheReadOnly)
      return runtimeFailure(
        "conflict",
        "Cached conversation is read-only until synchronization succeeds",
        conversationId,
      );
    const lifecycle = this.#snapshotStore.state.snapshot.lifecycle;
    if (lifecycle !== undefined && !isChatLifecycleOperable(lifecycle)) {
      return runtimeFailure(
        lifecycle.status === "auth-required"
          ? "authentication"
          : lifecycle.status === "subscription-failed"
            ? "network"
            : "conflict",
        `Conversation is not operable while lifecycle is ${lifecycle.status}`,
        conversationId,
      );
    }
    const snapshot = this.#snapshotStore.state.snapshot;
    if (options?.requiresRunStatus && snapshot.runStatusUnavailable) {
      return runtimeFailure(
        "conflict",
        "Conversation run status is unavailable",
        conversationId,
      );
    }
    return { ok: true, value: snapshot };
  }

  #subscribeGateway(
    input: LoadConversationInput,
    notificationQueue: GatewayNotificationQueue,
  ): Promise<GatewayResult<GatewaySubscription>> {
    return Promise.resolve(
      this.#gateway.subscribe(
        {
          conversationId: input.conversationId,
          deadlineAt: input.deadlineAt,
        },
        {
          next: (update) =>
            notificationQueue.enqueue({ kind: "update", update }),
          error: (error) => notificationQueue.enqueue({ kind: "error", error }),
        },
      ),
    );
  }

  async #discardGatewaySubscription(
    subscribed: GatewayResult<GatewaySubscription>,
    input: LoadConversationInput,
  ): Promise<void> {
    if (!subscribed.ok) return;
    await this.#runSubscriptionCleanup(
      () => subscribed.value.dispose(input),
      input.conversationId,
    );
  }

  #clearPendingLoad(requestId: number): void {
    if (this.#pendingLoadRequestId === requestId) {
      this.#pendingLoadConversationId = undefined;
      this.#pendingLoadConversationOverride = undefined;
      this.#pendingLoadRequestId = undefined;
    }
    if (this.#pendingHandoff?.requestId === requestId) {
      this.#pendingHandoff = undefined;
    }
  }

  #captureHandoff(notification: GatewayNotification, generation: number): void {
    const handoff = this.#pendingHandoff;
    const state = this.#snapshotStore.state;
    if (
      handoff === undefined ||
      handoff.sourceGeneration !== generation ||
      state?.snapshot.conversation.id !== handoff.conversationId
    ) {
      return;
    }
    if (notification.kind === "update") {
      if (
        notification.update.kind === "lifecycle.changed" ||
        (notification.update.kind === "error.reported" &&
          notification.update.scope?.kind === "subscription")
      ) {
        return;
      }
      if (notification.update.kind === "error.resolved") {
        const errorId = notification.update.errorId;
        const occurrence = state.snapshot.activeErrors?.find(
          ({ id }) => id === errorId,
        );
        if (occurrence?.scope.kind === "subscription") return;
      }
      const targetConversationId = updateConversationId(notification.update);
      if (
        targetConversationId !== undefined &&
        targetConversationId !== handoff.conversationId
      ) {
        return;
      }
    }
    if (
      notification.kind === "error" &&
      notification.error.conversationId !== undefined
    ) {
      return;
    }
    handoff.enqueue(notification);
  }

  #applyGatewayUpdate(update: ChatUpdate, generation: number): void {
    if (
      update.kind === "error.reported" &&
      update.errorId !== undefined &&
      update.source !== undefined &&
      update.scope !== undefined &&
      update.generation !== undefined
    ) {
      const marker = { error: update.error, generation };
      this.#structuredGatewayErrorMarker = marker;
      void Promise.resolve().then(() => {
        if (this.#structuredGatewayErrorMarker === marker) {
          this.#structuredGatewayErrorMarker = undefined;
        }
      });
    } else {
      this.#structuredGatewayErrorMarker = undefined;
    }
    this.#captureHandoff({ kind: "update", update }, generation);
    if (
      this.#disposed ||
      generation !== this.#generation ||
      this.#snapshotStore.state === null
    ) {
      return;
    }
    const reportedErrorId =
      update.kind === "error.reported"
        ? (update.errorId ??
          update.error.diagnostic?.errorId ??
          this.#diagnostics.nextId())
        : undefined;
    if (update.kind === "error.reported") {
      const error = {
        ...update.error,
        conversationId:
          update.scope?.kind === "global"
            ? undefined
            : (update.conversationId ?? update.error.conversationId),
        diagnostic: {
          ...update.error.diagnostic,
          generation: update.generation ?? generation,
          errorId: reportedErrorId,
        },
      };
      this.#diagnostics.record(
        error,
        update.source ?? "runtime",
        update.scope ??
          (error.conversationId === undefined
            ? { kind: "global" }
            : { kind: "conversation", id: error.conversationId }),
        reportedErrorId,
      );
    } else if (update.kind === "error.resolved") {
      const occurrence = this.getSnapshot()?.activeErrors?.find(
        (item) => item.id === update.errorId,
      );
      const diagnosticId =
        occurrence?.error.diagnostic?.errorId ?? update.errorId;
      const record = this.#diagnostics
        .read()
        .find(
          (item) =>
            item.id === diagnosticId &&
            (item.conversationId === update.conversationId ||
              item.scope.kind === "global"),
        );
      this.#diagnostics.resolve(
        diagnosticId,
        record === undefined ? update.conversationId : record.conversationId,
      );
    }
    let state = this.#snapshotStore.latestState()!;
    const recovery = this.#provisionalRecovery;
    if (
      recovery !== undefined &&
      (recovery.generation !== generation ||
        recovery.conversationId !== state.snapshot.conversation.id)
    )
      this.#provisionalRecovery = undefined;
    if (
      update.kind === "lifecycle.changed" &&
      (update.lifecycle.status === "reconnecting" ||
        update.lifecycle.status === "recovering") &&
      this.#provisionalRecovery === undefined
    ) {
      this.#provisionalRecovery = {
        conversationId: state.snapshot.conversation.id,
        generation,
        baseline: state.timeline,
        seen: new Set(),
      };
    }
    const activeRecovery = this.#provisionalRecovery;
    if (
      activeRecovery !== undefined &&
      update.kind === "timeline.upsert" &&
      update.item.kind === "message" &&
      update.item.provenance?.source === "history"
    )
      activeRecovery.seen.add(getTimelineItemKey(update.item));
    if (
      activeRecovery !== undefined &&
      update.kind === "lifecycle.changed" &&
      update.lifecycle.status !== "reconnecting" &&
      update.lifecycle.status !== "recovering"
    ) {
      if (
        update.lifecycle.status === "degraded" &&
        update.lifecycle.recovery?.source === "rest-rebase" &&
        update.lifecycle.recovery.assurance === "best-effort"
      ) {
        const current = new Map(
          state.timeline.items.map((item) => [getTimelineItemKey(item), item]),
        );
        const unchanged = activeRecovery.baseline.items.filter(
          (item) =>
            item.kind === "message" &&
            item.provenance?.kind === "provisional" &&
            !activeRecovery.seen.has(getTimelineItemKey(item)) &&
            deepEqual(item, current.get(getTimelineItemKey(item))),
        );
        const keys = new Set(unchanged.map(getTimelineItemKey));
        const timeline = createTimelineState(
          retainProvisionalTimeline(
            state.timeline.items.filter(
              (item) => !keys.has(getTimelineItemKey(item)),
            ),
            unchanged,
            (this.#pendingSends.get(state.snapshot.conversation.id) ?? 0) ===
              0 && hasNoActiveRun(state.snapshot),
          ),
        );
        state = updateSnapshotState(state, { timeline });
      }
      this.#provisionalRecovery = undefined;
    }
    const prepared =
      update.kind === "error.reported"
        ? {
            ...update,
            error: {
              ...update.error,
              conversationId:
                update.scope?.kind === "global"
                  ? undefined
                  : (update.conversationId ?? update.error.conversationId),
              diagnostic: {
                ...update.error.diagnostic,
                errorId: reportedErrorId,
                generation: update.generation,
              },
            },
          }
        : update.kind === "timeline.upsert" &&
            update.item.kind === "message" &&
            update.item.provenance?.kind === "provisional" &&
            update.item.provenance.source !== "history" &&
            update.item.provenance.reviewRequired === true &&
            ((this.#pendingSends.get(state.snapshot.conversation.id) ?? 0) >
              0 ||
              state.snapshot.run !== null) &&
            !state.timeline.items.some(
              (item) =>
                item.kind === "message" &&
                item.id === update.item.id &&
                item.provenance?.kind === "provisional" &&
                item.provenance.reviewRequired === true,
            )
          ? {
              ...update,
              item: {
                ...update.item,
                provenance: {
                  ...update.item.provenance,
                  reviewRequired: false,
                },
              },
            }
          : this.#cache !== undefined &&
              update.kind === "snapshot.replace" &&
              update.snapshot.conversation.id === state.snapshot.conversation.id
            ? {
                ...update,
                snapshot: this.#cache.mergeHistory(
                  update.snapshot,
                  state.snapshot,
                  (this.#pendingSends.get(state.snapshot.conversation.id) ??
                    0) === 0 && hasNoActiveRun(update.snapshot),
                ),
              }
            : update;
    this.#commitSnapshot(
      this.#guardInteractionTransition(
        state,
        applySnapshotUpdate(state, prepared),
      ),
    );
  }

  #guardInteractionTransition(
    current: SnapshotState,
    candidate: SnapshotState,
  ): SnapshotState {
    const currentInteraction = current.snapshot.pendingInteraction;
    const candidateInteraction = candidate.snapshot.pendingInteraction;
    if (
      candidateInteraction !== undefined &&
      !hasSameInteractionIdentity(currentInteraction, candidateInteraction) &&
      this.#retiredInteractionIdentities.has(
        interactionIdentityKey(candidateInteraction),
      )
    ) {
      const guarded = updateSnapshotState(candidate, {
        pendingInteraction: currentInteraction,
      });
      return applyRuntimeSnapshotError(
        guarded,
        retiredInteractionError(current.snapshot.conversation.id),
        `runtime:retired-interaction:${candidateInteraction.requestId}:${candidateInteraction.revision}`,
      );
    }
    if (
      currentInteraction !== undefined &&
      !hasSameInteractionIdentity(currentInteraction, candidateInteraction)
    ) {
      if (candidateInteraction !== undefined) {
        const inFlightKey = interactionAnswerInFlightKey(
          this.#conversationEpoch,
          current.snapshot.conversation.id,
          currentInteraction,
        );
        if (this.#interactionAnswersInFlight.has(inFlightKey)) {
          this.#supersededInteractionAnswers.add(inFlightKey);
        }
      }
      this.#retireInteractionIdentity(currentInteraction);
    }
    return candidate;
  }

  #retireInteractionIdentity(identity: InteractionIdentity): void {
    const key = interactionIdentityKey(identity);
    this.#retiredInteractionIdentities.delete(key);
    this.#retiredInteractionIdentities.add(key);
    while (
      this.#retiredInteractionIdentities.size >
      MAX_RETIRED_INTERACTION_IDENTITIES
    ) {
      const oldest = this.#retiredInteractionIdentities.values().next().value;
      if (oldest === undefined) return;
      this.#retiredInteractionIdentities.delete(oldest);
    }
  }

  #applyGatewayError(error: ChatError, generation: number): void {
    const marker = this.#structuredGatewayErrorMarker;
    this.#structuredGatewayErrorMarker = undefined;
    if (marker?.generation === generation && deepEqual(marker.error, error)) {
      return;
    }
    this.#captureHandoff({ kind: "error", error }, generation);
    this.#reportError(error, generation);
  }

  #reportError(
    error: ChatError,
    generation: number,
    source: ChatErrorSource = "runtime",
    alreadyRecorded = false,
  ): void {
    if (
      this.#disposed ||
      generation !== this.#generation ||
      this.#snapshotStore.state === null ||
      (error.conversationId !== undefined &&
        error.conversationId !==
          this.#snapshotStore.state.snapshot.conversation.id)
    ) {
      return;
    }
    const state = this.#snapshotStore.latestState()!;
    const errorId =
      error.diagnostic?.errorId ??
      `runtime:${generation}:error:${++this.#errorSequence}`;
    const lifecycle = state.snapshot.lifecycle;
    const immutableError = cloneImmutable({
      ...error,
      diagnostic: {
        generation: lifecycle?.generation,
        reconnectAttempt: lifecycle?.reconnectAttempt,
        recoveryComplete: lifecycle?.recovery?.complete,
        recoveryAssurance: lifecycle?.recovery?.assurance,
        ...error.diagnostic,
        errorId,
      },
    });
    const existingOccurrences =
      state.snapshot.activeErrors ??
      (state.snapshot.error === undefined
        ? []
        : [
            cloneImmutable({
              id: "runtime:legacy-snapshot",
              error: state.snapshot.error,
              source: "runtime" as const,
              scope: {
                kind: "conversation" as const,
                id: state.snapshot.conversation.id,
              },
              generation: state.snapshot.lifecycle?.generation ?? 0,
            }),
          ]);
    const occurrence = cloneImmutable({
      id: errorId,
      error: immutableError,
      source,
      scope:
        source === "command"
          ? { kind: "command" as const, id: errorId }
          : immutableError.conversationId === undefined
            ? { kind: "global" as const }
            : {
                kind: "conversation" as const,
                id: immutableError.conversationId,
              },
      generation,
    });
    if (!alreadyRecorded)
      this.#diagnostics.record(
        immutableError,
        source,
        occurrence.scope,
        errorId,
      );
    const retained = existingOccurrences.filter(
      (item) =>
        !(
          item.id === occurrence.id &&
          JSON.stringify(item.scope) === JSON.stringify(occurrence.scope) &&
          item.error.diagnostic?.operationId ===
            occurrence.error.diagnostic?.operationId
        ),
    );
    this.#commitSnapshot(
      updateSnapshotState(state, {
        activeErrors: Object.freeze([...retained, occurrence]),
        error: occurrence.error,
      }),
    );
  }

  #reportUnhandledError(failure: ChatClientUnhandledError): void {
    try {
      this.#onUnhandledError?.(Object.freeze(failure));
    } catch {
      // A diagnostic hook must not interfere with Runtime state transitions.
    }
  }

  #runSubscriptionCleanup(
    cleanup: () => unknown,
    conversationId: string,
  ): Promise<void> {
    return runCleanup(cleanup, (cause) => {
      this.#reportUnhandledError({
        cause,
        conversationId,
        source: "subscription-cleanup",
      });
    });
  }
}

export const createChatClient = (options: ChatClientOptions): ChatClient =>
  new ChatClient(options);
