import {
  safeDiagnosticError,
  type ChatErrorDiagnostic,
} from "@turingfocus/chat-protocol";
import {
  chatErrorSchema,
  createGatewayDeadlineExceededError,
  isGatewayDeadlineExceeded,
  type ChatError,
  type GatewayRequestOptions,
  type GatewayResult,
  type SessionOperation,
  type SessionRequest,
} from "@turingfocus/chat-protocol";
import type { z } from "zod/v4";

import { awaitBounded } from "./bounded.js";
import { responseEnvelopeSchema } from "./dto.js";
import {
  sanitizeCredentialError,
  sanitizeCredentialPayload,
  sanitizeCredentialRaw,
  sanitizeCredentialText,
  TransportPayloadError,
} from "./redaction.js";
import { isValidTFRobotSession } from "./types.js";
import type { TFRobotGatewayOptions, TFRobotSession } from "./types.js";

const HTTP_TIMEOUT_STATUS = 408;
const MAX_TIMER_DELAY = 2_147_483_647;

const sessionHeaders = (session: TFRobotSession): Headers => {
  const headers = new Headers({ Accept: "application/json" });
  if (session.kind === "bearer") {
    headers.set("Authorization", `Bearer ${session.token}`);
  } else {
    headers.set("admin_key", session.adminKey);
  }
  return headers;
};

const statusErrorCode = (status: number): ChatError["code"] => {
  if (status === 401) return "authentication";
  if (status === 403) return "authorization";
  if (status === 404) return "not-found";
  if (status === 409) return "conflict";
  if (status === 422) return "validation";
  if (status >= 500) return "server";
  return "unknown";
};

const isRetryableStatus = (status: number): boolean =>
  status === HTTP_TIMEOUT_STATUS || status === 429 || status >= 500;

const safeDetails = (
  value: unknown,
  credentialValues: Iterable<string>,
): {
  readonly details?: ReturnType<typeof sanitizeCredentialRaw> | undefined;
} => {
  try {
    return { details: sanitizeCredentialRaw(value, credentialValues) };
  } catch {
    return {};
  }
};

const responseMessage = (
  payload: unknown,
  fallback: string,
  credentialValues: Iterable<string>,
): string => {
  if (typeof payload === "string") {
    return sanitizeCredentialText(payload, credentialValues);
  }
  if (payload !== null && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    if (typeof record["detail"] === "string") {
      return sanitizeCredentialText(record["detail"], credentialValues);
    }
    if (typeof record["message"] === "string") {
      return sanitizeCredentialText(record["message"], credentialValues);
    }
  }
  return fallback;
};

interface RequestInput<T> {
  readonly diagnosticOperation?: string;
  readonly body?: unknown;
  readonly formData?: FormData | undefined;
  readonly conversationId?: string | undefined;
  readonly method: "DELETE" | "GET" | "PATCH" | "POST";
  readonly operation: SessionOperation;
  readonly options: GatewayRequestOptions;
  readonly path: string;
  readonly query?: Readonly<Record<string, number | string | undefined>>;
  readonly schema: z.ZodType<T>;
  /** One request-scoped session shared with a Socket connect/reconnect. */
  readonly session?: TFRobotSession | undefined;
  /** Coalesces invalidation across reads using the same pinned session. */
  readonly sessionInvalidations?: Map<number, Promise<void>> | undefined;
  readonly signal?: AbortSignal | undefined;
}

type TFRobotHttpOptions = Pick<
  TFRobotGatewayOptions,
  "baseUrl" | "sessionProvider" | "fetch" | "now" | "onDiagnostic"
>;

export class TFRobotHttpClient {
  readonly #baseUrl: URL;
  readonly #fetch: typeof globalThis.fetch;
  readonly #inFlight = new Set<AbortController>();
  readonly #now: () => number;
  readonly #options: TFRobotHttpOptions;
  #disposed = false;

  constructor(options: TFRobotHttpOptions | TFRobotGatewayOptions) {
    this.#options = options;
    this.#baseUrl = new URL(
      options.baseUrl.endsWith("/") ? options.baseUrl : `${options.baseUrl}/`,
    );
    // Browsers brand-check `fetch`: a host-provided reference stored as-is and
    // invoked as `this.#fetch(...)` throws "Illegal invocation" before the
    // request leaves the page. Wrapping drops that foreign receiver, the
    // default transport keeps resolving `globalThis.fetch` lazily per call and
    // an empty `fetch` option keeps falling back to the global one.
    const injectedFetch = options.fetch;
    this.#fetch =
      injectedFetch == null
        ? (input, init) => globalThis.fetch(input, init)
        : (input, init) => injectedFetch(input, init);
    this.#now = options.now ?? Date.now;
  }

  async request<T>(input: RequestInput<T>): Promise<GatewayResult<T>> {
    const start = this.#now();
    const createContext = (): {
      value: ChatErrorDiagnostic;
      credentials: readonly string[];
    } => ({
      credentials: [],
      value: {
        phase: "session",
        operation: input.diagnosticOperation ?? input.operation,
        method: input.method,
        // Only fixed route segments survive. IDs, query values and host URLs do not.
        path:
          "/" +
          input.path
            .split(/[/?#]/u)
            .filter(Boolean)
            .map((segment) =>
              [
                "v1",
                "chat",
                "dashboard",
                "remote",
                "source",
                "cos",
                "conversations",
                "platforms",
                "messages",
                "events",
                "status",
                "interrupt",
                "cancel",
                "upload",
                "attachments",
                "answer",
                "interaction",
                "runs",
              ].includes(segment)
                ? segment
                : ":id",
            )
            .join("/"),
        timeoutMs: Math.max(0, input.options.deadlineAt - start),
      },
    });
    let context = createContext();
    let result = await this.#request(input, context);
    let retriedRejectedSession = false;
    if (
      !result.ok &&
      result.error.code === "authentication" &&
      context.value.httpStatus === 401 &&
      input.session === undefined &&
      !this.#disposed &&
      this.#now() < input.options.deadlineAt
    ) {
      // A rejected credential was just invalidated on the provider, so one
      // retry resolves a fresh session instead of failing the caller with a
      // stale token. A second rejection is returned as-is.
      retriedRejectedSession = true;
      context = createContext();
      result = await this.#request(input, context, { skipInvalidation: true });
    }
    if (result.ok) return result;
    const status = context.value.httpStatus;
    const unconfirmedAuthenticationRetry =
      retriedRejectedSession &&
      status !== 401 &&
      status !== 403 &&
      status !== 404 &&
      result.error.code !== "authentication" &&
      result.error.code !== "authorization" &&
      result.error.code !== "not-found";
    const rawError: ChatError = {
      ...result.error,
      diagnostic: {
        ...result.error.diagnostic,
        ...context.value,
        elapsedMs: Math.max(0, this.#now() - start),
        reasonCode: unconfirmedAuthenticationRetry
          ? "authentication-retry-unconfirmed"
          : result.error.code === "timeout"
            ? (context.value.reasonCode ?? "deadline-exceeded")
            : context.value.httpStatus !== undefined &&
                context.value.httpStatus >= 400
              ? `http-${context.value.httpStatus}`
              : context.value.businessCode !== undefined
                ? `business-${context.value.businessCode}`
                : result.error.code,
        outcome:
          context.value.phase === "session"
            ? "not-started"
            : (result.error.code === "timeout" ||
                  result.error.code === "network") &&
                input.method !== "GET"
              ? "unknown"
              : "failed",
      },
    };
    const knownMessages = [
      "Failed to fetch",
      "fetch failed",
      "Unauthorized",
      "Forbidden",
      "Not Found",
      "Internal Server Error",
      "Request timeout",
      "TFRobot response envelope is invalid",
      "TFRobot response data is invalid",
    ] as const;
    const originalMessage = knownMessages.find(
      (message) => message === result.error.message,
    );
    const error = sanitizeCredentialError(
      { ...rawError, diagnostic: { ...rawError.diagnostic, originalMessage } },
      context.credentials,
    );
    try {
      void Promise.resolve(
        this.#options.onDiagnostic?.(safeDiagnosticError(error)),
      ).catch(() => undefined);
    } catch {
      /* Isolated diagnostic sink. */
    }
    return { ok: false, error };
  }

  async #request<T>(
    input: RequestInput<T>,
    context: { value: ChatErrorDiagnostic; credentials: readonly string[] },
    attempt: { readonly skipInvalidation?: boolean } = {},
  ): Promise<GatewayResult<T>> {
    if (this.#disposed) {
      return {
        ok: false,
        error: chatErrorSchema.parse({
          code: "conflict",
          message: "TFRobot Gateway is disposed",
          retryable: false,
        }),
      };
    }
    if (isGatewayDeadlineExceeded(input.options, this.#now())) {
      return {
        ok: false,
        error: createGatewayDeadlineExceededError(),
      };
    }

    const controller = new AbortController();
    const abortFromCaller = (): void => controller.abort();
    input.signal?.addEventListener("abort", abortFromCaller, { once: true });
    if (input.signal?.aborted === true) controller.abort();
    this.#inFlight.add(controller);
    const timeout = setTimeout(
      () => controller.abort(),
      Math.min(
        MAX_TIMER_DELAY,
        Math.max(0, input.options.deadlineAt - this.#now()),
      ),
    );
    let credentialValues: readonly string[] = [];
    let errorConversationId: string | undefined;
    try {
      const sessionRequest: SessionRequest = {
        purpose: "request",
        operation: input.operation,
        ...(input.conversationId === undefined
          ? {}
          : { conversationId: input.conversationId }),
      };
      let session = input.session;
      if (session === undefined) {
        const sessionOutcome = await awaitBounded(
          () => this.#options.sessionProvider.getSession(sessionRequest),
          {
            deadlineAt: input.options.deadlineAt,
            now: this.#now,
            signal: controller.signal,
          },
        );
        switch (sessionOutcome.kind) {
          case "aborted":
          case "deadline": {
            return this.#interruptedResult(errorConversationId);
          }
          case "error": {
            return {
              ok: false,
              error: chatErrorSchema.parse({
                code: "authentication",
                message: "Unable to obtain a TFRobot session",
                retryable: true,
              }),
            };
          }
          case "value": {
            session = sessionOutcome.value;
          }
        }
      }
      if (!isValidTFRobotSession(session)) {
        return {
          ok: false,
          error: chatErrorSchema.parse({
            code: "authentication",
            message: "SessionProvider returned invalid TFRobot credentials",
            retryable: true,
          }),
        };
      }
      if (session.kind === "bearer") {
        credentialValues = [session.token];
      } else {
        credentialValues = [session.adminKey];
      }
      context.credentials = credentialValues;
      if (input.conversationId !== undefined) {
        errorConversationId = sanitizeCredentialText(
          input.conversationId,
          credentialValues,
        );
      }
      const url = new URL(input.path.replace(/^\//u, ""), this.#baseUrl);
      for (const [key, value] of Object.entries(input.query ?? {})) {
        if (value !== undefined) url.searchParams.set(key, String(value));
      }
      const headers = sessionHeaders(session);
      if (input.body !== undefined) {
        headers.set("Content-Type", "application/json");
      }
      const requestBody =
        input.formData !== undefined
          ? input.formData
          : input.body === undefined
            ? undefined
            : JSON.stringify(input.body);
      context.value = { ...context.value, phase: "request" };
      const responseOutcome = await awaitBounded(
        () =>
          this.#fetch(url, {
            method: input.method,
            headers,
            signal: controller.signal,
            ...(requestBody === undefined ? {} : { body: requestBody }),
          }),
        {
          deadlineAt: input.options.deadlineAt,
          now: this.#now,
          signal: controller.signal,
        },
      );
      if (
        responseOutcome.kind === "aborted" ||
        responseOutcome.kind === "deadline"
      ) {
        return this.#interruptedResult(errorConversationId);
      }
      if (responseOutcome.kind === "error") throw responseOutcome.reason;
      const response = responseOutcome.value;
      context.value = {
        ...context.value,
        phase: "response",
        httpStatus: response.status,
        requestId: response.headers.get("x-request-id") ?? undefined,
        traceId:
          response.headers.get("x-trace-id") ??
          response.headers.get("traceparent") ??
          undefined,
      };
      const payloadOutcome = await awaitBounded(() => response.json(), {
        deadlineAt: input.options.deadlineAt,
        now: this.#now,
        signal: controller.signal,
      });
      if (
        payloadOutcome.kind === "aborted" ||
        payloadOutcome.kind === "deadline"
      ) {
        return this.#interruptedResult(errorConversationId);
      }
      const payload: unknown =
        payloadOutcome.kind === "error" ? undefined : payloadOutcome.value;
      if (
        payload !== null &&
        typeof payload === "object" &&
        "code" in payload &&
        (typeof payload.code === "string" || typeof payload.code === "number")
      )
        context.value = {
          ...context.value,
          businessCode: String(payload.code),
        };
      if (!response.ok) {
        const error = chatErrorSchema.parse({
          code: statusErrorCode(response.status),
          message: responseMessage(
            payload,
            `TFRobot request failed with HTTP ${response.status}`,
            credentialValues,
          ),
          retryable: isRetryableStatus(response.status),
          ...(errorConversationId === undefined
            ? {}
            : { conversationId: errorConversationId }),
          ...safeDetails(
            {
              status: response.status,
              payload,
            },
            credentialValues,
          ),
        });
        if (attempt.skipInvalidation !== true) {
          const invalidation =
            input.sessionInvalidations?.get(response.status) ??
            this.#invalidateSession(response.status, error);
          input.sessionInvalidations?.set(response.status, invalidation);
          if (input.session !== undefined && response.status === 401) {
            // A pinned-session caller owns the retry and must wait until the
            // host has invalidated that credential before reacquiring it.
            const invalidated = await awaitBounded(() => invalidation, {
              deadlineAt: input.options.deadlineAt,
              now: this.#now,
              signal: controller.signal,
            });
            if (
              invalidated.kind === "deadline" ||
              invalidated.kind === "aborted"
            ) {
              context.value = {
                ...context.value,
                reasonCode: "session-invalidation-timeout",
              };
              return this.#interruptedResult(errorConversationId);
            }
          }
        }
        return { ok: false, error };
      }
      const envelope = responseEnvelopeSchema.safeParse(payload);
      if (!envelope.success || envelope.data.code !== 200) {
        return {
          ok: false,
          error: chatErrorSchema.parse({
            code: "validation",
            message: envelope.success
              ? sanitizeCredentialText(envelope.data.message, credentialValues)
              : "TFRobot response envelope is invalid",
            retryable: false,
            ...(errorConversationId === undefined
              ? {}
              : { conversationId: errorConversationId }),
          }),
        };
      }
      const parsed = input.schema.safeParse(
        sanitizeCredentialPayload(envelope.data.data, credentialValues),
      );
      if (!parsed.success) {
        return {
          ok: false,
          error: chatErrorSchema.parse({
            code: "validation",
            message: "TFRobot response data is invalid",
            retryable: false,
            ...(errorConversationId === undefined
              ? {}
              : { conversationId: errorConversationId }),
            ...safeDetails(
              {
                issues: parsed.error.issues.map(({ code, path }) => ({
                  code,
                  path,
                })),
              },
              credentialValues,
            ),
          }),
        };
      }
      if (
        controller.signal.aborted ||
        isGatewayDeadlineExceeded(input.options, this.#now())
      ) {
        return this.#interruptedResult(errorConversationId);
      }
      return { ok: true, value: parsed.data };
    } catch (reason) {
      if (reason instanceof TransportPayloadError) {
        return {
          ok: false,
          error: chatErrorSchema.parse({
            code: "validation",
            message: reason.message,
            retryable: false,
            ...(errorConversationId === undefined
              ? {}
              : { conversationId: errorConversationId }),
          }),
        };
      }
      const injectedError = chatErrorSchema.safeParse(reason);
      if (injectedError.success) {
        return {
          ok: false,
          error: sanitizeCredentialError(injectedError.data, credentialValues),
        };
      }
      if (
        controller.signal.aborted ||
        isGatewayDeadlineExceeded(input.options, this.#now())
      ) {
        return {
          ok: false,
          error: createGatewayDeadlineExceededError(errorConversationId),
        };
      }
      return {
        ok: false,
        error: chatErrorSchema.parse({
          code: "network",
          message:
            reason instanceof Error
              ? sanitizeCredentialText(reason.message, credentialValues)
              : "TFRobot network request failed",
          retryable: true,
          ...(errorConversationId === undefined
            ? {}
            : { conversationId: errorConversationId }),
        }),
      };
    } finally {
      clearTimeout(timeout);
      input.signal?.removeEventListener("abort", abortFromCaller);
      this.#inFlight.delete(controller);
    }
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const controller of this.#inFlight) controller.abort();
    this.#inFlight.clear();
  }

  #interruptedResult<T>(conversationId?: string): GatewayResult<T> {
    if (this.#disposed) {
      return {
        ok: false,
        error: chatErrorSchema.parse({
          code: "conflict",
          message: "TFRobot Gateway is disposed",
          retryable: false,
          ...(conversationId === undefined ? {} : { conversationId }),
        }),
      };
    }
    return {
      ok: false,
      error: createGatewayDeadlineExceededError(conversationId),
    };
  }

  async #invalidateSession(status: number, error: ChatError): Promise<void> {
    if (status !== 401 && status !== 403) return;
    try {
      await this.#options.sessionProvider.onSessionInvalid?.({
        reason: status === 401 ? "expired" : "forbidden",
        error,
      });
    } catch {
      // A host refresh failure must not replace the original request error.
    }
  }
}
