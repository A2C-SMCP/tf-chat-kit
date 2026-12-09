import { createServer } from "node:http";

import { Server as SocketIoServer, type Socket } from "socket.io";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createTFRobotChatGateway } from "../packages/chat-gateway-tfrobot/src/index.js";
import type { ChatUpdate } from "../packages/chat-protocol/src/index.js";
import {
  createChatClient,
  createConversationWorkspaceController,
} from "../packages/chat-runtime/src/index.js";

const deadlineAt = (): number => Date.now() + 5_000;

describe("TFRobot Gateway real Socket.IO lifecycle", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    await Promise.allSettled(cleanups.splice(0).map((cleanup) => cleanup()));
  });

  it("uses a minimal preflight and downloads full history only after join", async () => {
    const counts: string[] = [];
    let joined = false;
    let fullDownloads = 0;
    const httpServer = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://localhost");
      let data: unknown = { taskId: null, working: false };
      if (url.pathname.endsWith("/conversations"))
        data = {
          conversations: [
            { conversationId: 42, title: "Read once", description: null },
          ],
          cursor: null,
        };
      if (url.pathname.endsWith("/messages")) {
        const count = url.searchParams.get("count")!;
        counts.push(count);
        if (count !== "1") {
          expect(joined).toBe(true);
          fullDownloads++;
        }
        data = {
          messages:
            count === "1"
              ? []
              : [
                  {
                    msgId: "after-preflight",
                    conversationId: 42,
                    role: "assistant",
                    msgType: "text",
                    content: "Arrived between preflight and join",
                    createTimestamp: 1000,
                  },
                ],
          events: [],
          cursor: null,
        };
      }
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ code: 200, message: "Success", data }));
    });
    const io = new SocketIoServer(httpServer, { transports: ["websocket"] });
    io.of("/chat").on("connection", (socket) =>
      socket.on("join_conversation", (_payload, acknowledge) => {
        joined = true;
        acknowledge();
      }),
    );
    await new Promise<void>((resolve) =>
      httpServer.listen(0, "127.0.0.1", resolve),
    );
    const address = httpServer.address();
    if (!address || typeof address === "string")
      throw new Error("Missing TCP port");
    const origin = `http://127.0.0.1:${address.port}`;
    const client = createChatClient({
      gateway: createTFRobotChatGateway({
        baseUrl: origin,
        socketNamespaceUrl: `${origin}/chat`,
        serverProfile: { kind: "current-server" },
        messageCreatorProvider: () => ({ name: "Fixture", uid: "fixture" }),
        sessionProvider: {
          getSession: () => ({ kind: "bearer", token: "fixture" }),
        },
      }),
    });
    try {
      const result = await client.loadConversation({
        conversationId: "42",
        deadlineAt: deadlineAt(),
      });
      expect(result.ok).toBe(true);
      expect(counts).toEqual(["1", "-20"]);
      expect(fullDownloads).toBe(1);
      expect(client.getSnapshot()?.timeline).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            content: {
              kind: "text",
              text: "Arrived between preflight and join",
            },
          }),
        ]),
      );
    } finally {
      await client.dispose({ deadlineAt: deadlineAt() });
      await new Promise<void>((resolve) => io.close(() => resolve()));
      if (httpServer.listening)
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });

  it.each([
    { statusHttp: 500, historyHttp: 200, errorCode: undefined },
    {
      statusHttp: 500,
      historyHttp: 200,
      holdStatus: true,
      errorCode: undefined,
    },
    { statusHttp: 500, historyHttp: 500, errorCode: "server" },
    { statusHttp: 401, historyHttp: 200, holdRefreshedStatusBody: true },
    { statusHttp: 401, historyHttp: 200, errorCode: "authentication" },
    {
      statusHttp: 401,
      historyHttp: 200,
      holdUnauthorizedStatusBody: true,
      errorCode: "authentication",
    },
    { statusHttp: 403, historyHttp: 200, errorCode: "authorization" },
    { statusHttp: 403, historyHttp: 500, errorCode: "authorization" },
    {
      preflightStatusHttp: 500,
      statusHttp: 403,
      historyHttp: 500,
      errorCode: "authorization",
    },
    {
      preflightStatusHttp: 500,
      statusHttp: 403,
      historyHttp: 200,
      holdFullHistory: true,
      errorCode: "authorization",
    },
    { statusHttp: 404, historyHttp: 200, errorCode: "not-found" },
    { statusHttp: 500, historyHttp: 403, errorCode: "authorization" },
    {
      holdPreflightStatus: true,
      statusHttp: 200,
      historyHttp: 403,
      errorCode: "authorization",
    },
  ])(
    "opens existing history and preserves access failures ($statusHttp, $historyHttp, held status $holdStatus)",
    async ({
      preflightStatusHttp,
      statusHttp,
      historyHttp,
      holdFullHistory,
      holdStatus,
      holdPreflightStatus,
      holdRefreshedStatusBody,
      holdUnauthorizedStatusBody,
      errorCode,
    }) => {
      let statusRequests = 0;
      let runStatus = statusHttp;
      let statusHeld = holdStatus;
      let missedMessage = false;
      let recoveryStatusClosed = false;
      let denyRecoveryWithHeldBody = false;
      let fetchedSecondRecoveryPageWhileStatusHeld = false;
      let messagesStatus = historyHttp;
      let joins = 0;
      let sentMessages = 0;
      let currentSocket: Socket | undefined;
      const preflightTokens: Array<string | undefined> = [];
      const httpServer = createServer((request, response) => {
        const url = new URL(request.url ?? "/", "http://localhost");
        let status = 200;
        let data: unknown;
        if (url.pathname === "/v1/chat/conversations/42/status") {
          statusRequests++;
          if (holdUnauthorizedStatusBody) {
            response.writeHead(401, { "Content-Type": "application/json" });
            response.flushHeaders();
            return;
          }
          if (
            denyRecoveryWithHeldBody ||
            (holdRefreshedStatusBody && statusRequests > 1)
          ) {
            response.writeHead(denyRecoveryWithHeldBody ? 403 : 200, {
              "Content-Type": "application/json",
            });
            response.flushHeaders();
            return;
          }
          if ((statusRequests === 1 && holdPreflightStatus) || statusHeld) {
            if (missedMessage)
              response.once("close", () => {
                recoveryStatusClosed = true;
              });
            return;
          }
          status =
            statusRequests === 1
              ? (preflightStatusHttp ?? runStatus)
              : runStatus;
          data = { working: false, taskId: null };
        } else if (url.pathname === "/v1/chat/conversations/42/messages") {
          if (request.method === "POST") {
            sentMessages++;
            data = { taskId: "run-42" };
          } else {
            status = messagesStatus;
            if (url.searchParams.get("count") === "1") {
              preflightTokens.push(request.headers.authorization);
            } else if (holdFullHistory) {
              return;
            }
            const pagedRecovery =
              statusHeld &&
              missedMessage &&
              url.searchParams.get("count") === "-50";
            const secondRecoveryPage =
              url.searchParams.get("cursor") === "recovery-next";
            if (pagedRecovery && secondRecoveryPage)
              fetchedSecondRecoveryPageWhileStatusHeld = !recoveryStatusClosed;
            data = {
              messages: [
                ...(missedMessage && (!pagedRecovery || secondRecoveryPage)
                  ? [
                      {
                        msgId: "missed-while-offline",
                        conversationId: 42,
                        role: "assistant",
                        msgType: "text",
                        content: "Recovered without status",
                        createTimestamp: 2000,
                      },
                    ]
                  : []),
                ...(!pagedRecovery || secondRecoveryPage
                  ? [
                      {
                        msgId: "retained-message",
                        conversationId: 42,
                        role: "assistant",
                        msgType: "text",
                        content: "Previously saved history",
                        createTimestamp: 1000,
                      },
                    ]
                  : []),
              ],
              events: [],
              cursor:
                pagedRecovery && !secondRecoveryPage
                  ? "recovery-next"
                  : url.searchParams.get("count") === "1" ||
                      url.searchParams.has("cursor")
                    ? null
                    : "older",
            };
          }
        } else if (url.pathname === "/v1/chat/conversations") {
          data = {
            conversations: [{ conversationId: 42, title: "Existing" }],
            cursor: null,
          };
        } else {
          status = 404;
        }
        response.writeHead(status, { "Content-Type": "application/json" });
        response.end(
          JSON.stringify({
            code: status,
            message: status === 200 ? "Success" : url.pathname,
            data,
          }),
        );
      });
      const io = new SocketIoServer(httpServer, { transports: ["websocket"] });
      const handshakeTokens: unknown[] = [];
      io.of("/chat").on("connection", (socket) => {
        currentSocket = socket;
        handshakeTokens.push(socket.handshake.auth["token"]);
        socket.on("join_conversation", (_payload, acknowledge) => {
          joins++;
          acknowledge();
        });
      });
      await new Promise<void>((resolve) =>
        httpServer.listen(0, "127.0.0.1", resolve),
      );
      const address = httpServer.address();
      if (!address || typeof address === "string")
        throw new Error("Missing TCP port");
      const origin = `http://127.0.0.1:${address.port}`;
      const gateway = createTFRobotChatGateway({
        baseUrl: origin,
        socketNamespaceUrl: `${origin}/chat`,
        serverProfile: { kind: "current-server" },
        messageCreatorProvider: () => ({ name: "Fixture", uid: "fixture" }),
        sessionProvider: {
          getSession: () => ({ kind: "bearer", token: "fixture" }),
        },
      });
      const client = createChatClient({ gateway });
      const workspace = createConversationWorkspaceController({
        client,
        getDeadlineAt: deadlineAt,
      });
      cleanups.push(async () => {
        workspace.dispose();
        await client.dispose({ deadlineAt: deadlineAt() });
        httpServer.closeAllConnections();
        await new Promise<void>((resolve) => io.close(() => resolve()));
      });

      const loadInput = () => ({
        conversationId: "42",
        deadlineAt: deadlineAt(),
      });
      if (holdRefreshedStatusBody) {
        expect(await gateway.loadConversation(loadInput())).toMatchObject({
          ok: false,
          error: {
            code: "authentication",
            diagnostic: {
              reasonCode: "authentication-retry-unconfirmed",
              httpStatus: 200,
            },
          },
        });
        expect(statusRequests).toBe(2);
        return;
      }
      await workspace.start();
      if (errorCode !== undefined) {
        expect(workspace.getSnapshot()).toMatchObject({
          selectionStatus: "error",
          selectionError: { code: errorCode },
        });
        expect(client.getSnapshot()).toBeNull();
        expect(joins).toBe(holdFullHistory ? 1 : 0);
        expect(await gateway.loadConversation(loadInput())).toMatchObject({
          ok: false,
          error: { code: errorCode },
        });
        if (statusHttp === 500 && historyHttp === 500) {
          messagesStatus = 200;
          expect(await workspace.selectConversation("42")).toMatchObject({
            ok: true,
            value: { runStatusUnavailable: true },
          });
        }
        return;
      }

      expect(workspace.getSnapshot()).toMatchObject({
        selectedConversationId: "42",
        selectionStatus: "ready",
      });
      expect(joins).toBe(1);
      expect(preflightTokens).toEqual(["Bearer fixture"]);
      expect(handshakeTokens).toEqual(["fixture"]);
      expect(client.getSnapshot()).toMatchObject({
        run: null,
        runStatusUnavailable: true,
        timeline: [{ content: { text: "Previously saved history" } }],
      });
      expect(await gateway.loadConversation(loadInput())).toMatchObject({
        ok: true,
        value: { runStatusUnavailable: true },
      });

      const send = { ...loadInput(), text: "Follow up" };
      expect(await client.sendText(send)).toMatchObject({
        ok: false,
        error: { code: "conflict" },
      });
      expect(await client.interrupt(loadInput())).toMatchObject({
        ok: false,
        error: { code: "conflict" },
      });
      expect(sentMessages).toBe(0);

      statusHeld = false;
      runStatus = 200;
      expect(await client.loadConversation(loadInput())).toMatchObject({
        ok: true,
      });
      expect(client.getSnapshot()?.runStatusUnavailable).toBeUndefined();
      expect(client.getSnapshot()?.run).toBeNull();
      expect(await client.sendText(send)).toMatchObject({ ok: true });
      expect(sentMessages).toBe(1);

      missedMessage = true;
      runStatus = 500;
      statusHeld = holdStatus;
      currentSocket!.conn.close();
      await vi.waitFor(
        () => {
          expect(client.getSnapshot()).toMatchObject({
            lifecycle: {
              status: "degraded",
              recovery: {
                complete: false,
                assurance: "best-effort",
                source: "rest-rebase",
              },
            },
            runStatusUnavailable: true,
            timeline: expect.arrayContaining([
              expect.objectContaining({
                content: expect.objectContaining({
                  text: "Recovered without status",
                }),
              }),
            ]),
          });
        },
        { timeout: 3000 },
      );
      expect(await client.sendText(send)).toMatchObject({ ok: false });
      expect(sentMessages).toBe(1);
      if (holdStatus)
        expect(fetchedSecondRecoveryPageWhileStatusHeld).toBe(true);

      statusHeld = false;
      // Loading an older page after status recovers must not swallow the
      // authoritative idle status that Runtime will receive on reconnect.
      runStatus = 500;
      expect(await client.loadConversation(loadInput())).toMatchObject({
        ok: true,
        value: { runStatusUnavailable: true },
      });
      runStatus = 200;
      expect(
        await client.loadConversation({
          ...loadInput(),
          previousCursor: "older",
        }),
      ).toMatchObject({
        ok: true,
        value: { runStatusUnavailable: true },
      });
      // An independent Gateway read can see idle while the active client
      // still has an unavailable status (for example, a discarded load).
      expect(await gateway.loadConversation(loadInput())).toMatchObject({
        ok: true,
        value: { run: null },
      });
      expect(client.getSnapshot()?.runStatusUnavailable).toBe(true);
      currentSocket!.conn.close();
      await vi.waitFor(
        () => {
          expect(client.getSnapshot()?.lifecycle).toMatchObject({
            status: "degraded",
            reconnectAttempt: 1,
          });
        },
        { timeout: 3000 },
      );
      expect(client.getSnapshot()?.runStatusUnavailable).toBeUndefined();

      if (holdStatus) {
        runStatus = 500;
        await client.loadConversation(loadInput());
        expect(client.getSnapshot()?.runStatusUnavailable).toBe(true);
        denyRecoveryWithHeldBody = true;
        expect(await gateway.loadConversation(loadInput())).toMatchObject({
          ok: false,
          error: { code: "authorization", diagnostic: { httpStatus: 403 } },
        });
        expect(await client.loadConversation(loadInput())).toMatchObject({
          ok: false,
          error: { code: "authorization" },
        });
        expect(client.getSnapshot()?.lifecycle?.status).toBe(
          "subscription-failed",
        );

        denyRecoveryWithHeldBody = false;
        runStatus = 200;
        expect(await client.loadConversation(loadInput())).toMatchObject({
          ok: true,
        });
        denyRecoveryWithHeldBody = true;
        messagesStatus = 500;
        currentSocket!.conn.close();
        await vi.waitFor(
          () => {
            expect(client.getSnapshot()?.lifecycle?.status).toBe(
              "auth-required",
            );
          },
          { timeout: 3000 },
        );
        return;
      }

      runStatus = 500;
      await client.loadConversation(loadInput());
      expect(client.getSnapshot()?.runStatusUnavailable).toBe(true);
      runStatus = 403;
      expect(
        await client.loadConversation({
          ...loadInput(),
          previousCursor: "older",
        }),
      ).toMatchObject({ ok: false, error: { code: "authorization" } });
      expect(client.getSnapshot()).toMatchObject({
        lifecycle: { status: "subscription-failed" },
        runStatusUnavailable: true,
      });
    },
    16_000,
  );

  it.each([401, 403, 200, 500, "hang"] as const)(
    "retries current-server subscription preflight once after a 401 (second status %s)",
    async (secondStatus) => {
      const statusTokens: Array<string | undefined> = [];
      const historyTokens: Array<string | undefined> = [];
      const handshakeTokens: unknown[] = [];
      let statusRequests = 0;
      let token = "rejected-session";
      const rejectedReplies: Array<() => void> = [];
      const httpServer = createServer((request, response) => {
        const isStatus = request.url?.endsWith("/status");
        (isStatus ? statusTokens : historyTokens).push(
          request.headers.authorization,
        );
        const rejectsInitialSession =
          request.headers.authorization === "Bearer rejected-session";
        if (isStatus) statusRequests++;
        const status = rejectsInitialSession
          ? 401
          : isStatus
            ? secondStatus
            : 200;
        const sendResponse = () => {
          if (status === "hang") return;
          response.writeHead(status, { "Content-Type": "application/json" });
          response.end(
            JSON.stringify({
              code: status,
              message: status === 200 ? "Success" : "Authentication failed",
              data: isStatus
                ? { working: false, taskId: null }
                : { messages: [], events: [] },
            }),
          );
        };
        if (rejectsInitialSession) {
          // Deliver both 401 responses before the pinned credential is refreshed.
          rejectedReplies.push(sendResponse);
          if (rejectedReplies.length === 2)
            rejectedReplies.forEach((reply) => reply());
        } else {
          sendResponse();
        }
      });
      const socketServer = new SocketIoServer(httpServer, {
        transports: ["websocket"],
      });
      socketServer.of("/chat").on("connection", (socket) => {
        handshakeTokens.push(socket.handshake.auth["token"]);
        socket.on("join_conversation", (_payload, acknowledge) =>
          acknowledge(),
        );
      });
      await new Promise<void>((resolve) =>
        httpServer.listen(0, "127.0.0.1", resolve),
      );
      const address = httpServer.address();
      if (address === null || typeof address === "string")
        throw new Error("Missing TCP port");
      const origin = `http://127.0.0.1:${address.port}`;
      const onSessionInvalid = vi.fn(async () => {
        await new Promise<void>((resolve) => setImmediate(resolve));
        token = "refreshed-session";
      });
      const updates: ChatUpdate[] = [];
      const gateway = createTFRobotChatGateway({
        baseUrl: origin,
        socketNamespaceUrl: `${origin}/chat`,
        serverProfile: { kind: "current-server" },
        messageCreatorProvider: () => ({ uid: "user-1", name: "User" }),
        sessionProvider: {
          getSession: () => ({ kind: "bearer", token }),
          onSessionInvalid,
        },
      });
      cleanups.push(async () => {
        await gateway.dispose({ deadlineAt: deadlineAt() });
        httpServer.closeAllConnections();
        await new Promise<void>((resolve) =>
          socketServer.close(() => resolve()),
        );
        if (httpServer.listening)
          await new Promise<void>((resolve) =>
            httpServer.close(() => resolve()),
          );
      });
      const result = await gateway.subscribe(
        { conversationId: "42", deadlineAt: deadlineAt() },
        { next: (update) => updates.push(update) },
      );
      expect(statusRequests).toBe(2);
      expect(onSessionInvalid).toHaveBeenCalledTimes(
        secondStatus === 401 || secondStatus === 403 ? 2 : 1,
      );
      expect(statusTokens).toEqual([
        "Bearer rejected-session",
        "Bearer refreshed-session",
      ]);
      if (secondStatus === 200) {
        expect(result.ok).toBe(true);
        expect(handshakeTokens).toEqual(["refreshed-session"]);
        expect(historyTokens.at(-1)).toBe("Bearer refreshed-session");
        expect(updates.at(-1)).toMatchObject({
          kind: "lifecycle.changed",
          lifecycle: { status: "degraded" },
        });
        expect(updates.some((update) => update.kind === "error.reported")).toBe(
          false,
        );
      } else {
        expect(result).toMatchObject({
          ok: false,
          error: {
            code: secondStatus === 403 ? "authorization" : "authentication",
          },
        });
        expect(handshakeTokens).toEqual([]);
      }
    },
  );

  it("acknowledges join, refreshes a server-forced disconnect, and verifies recovery", async () => {
    const httpServer = createServer();
    const socketServer = new SocketIoServer(httpServer, {
      transports: ["websocket"],
    });
    const namespace = socketServer.of("/chat");
    const serverSockets: Socket[] = [];
    const handshakeTokens: unknown[] = [];
    const replayedMessage = {
      msgId: "message-missed-while-offline",
      content: "Replayed after reconnect",
      additionalKwargs: {},
      attachments: null,
      createTimestamp: 1_773_705_600_000,
      creator: { uid: "agent-1", name: "Agent", avatar: null },
      conversationId: 42,
      role: "assistant",
      msgType: "text",
    };
    let joinCount = 0;
    let replayPending = false;
    let replayCount = 0;
    namespace.on("connection", (socket) => {
      serverSockets.push(socket);
      handshakeTokens.push(socket.handshake.auth["token"]);
      socket.on(
        "join_conversation",
        (
          payload: { readonly conversation_id?: unknown },
          acknowledge: (value: unknown) => void,
        ) => {
          joinCount += 1;
          expect(payload).toEqual({ conversation_id: "42" });
          if (joinCount === 2 && replayPending) {
            socket.emit("chat_message", replayedMessage);
            replayPending = false;
            replayCount += 1;
          }
          acknowledge(
            joinCount === 1
              ? { accepted: true }
              : {
                  accepted: true,
                  recovered: true,
                  cursor: "cursor-after-reconnect",
                },
          );
        },
      );
    });
    await new Promise<void>((resolve) => {
      httpServer.listen(0, "127.0.0.1", resolve);
    });
    const address = httpServer.address();
    if (address === null || typeof address === "string") {
      throw new Error("Socket.IO test server did not expose a TCP port");
    }
    const origin = `http://127.0.0.1:${address.port}`;
    const onSessionInvalid = vi.fn(async () => undefined);
    const getSession = vi.fn(
      (request: { readonly purpose: "connect" | "reconnect" | "request" }) =>
        request.purpose === "reconnect"
          ? { kind: "bearer" as const, token: "refreshed-token" }
          : { kind: "bearer" as const, token: "initial-token" },
    );
    const updates: ChatUpdate[] = [];
    const gateway = createTFRobotChatGateway({
      baseUrl: origin,
      socketNamespaceUrl: `${origin}/chat`,
      messageCreatorProvider: () => ({ uid: "user-1", name: "User" }),
      sessionProvider: {
        getSession,
        onSessionInvalid,
      },
      fetch: vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              code: 200,
              message: "Success",
              data: { working: false, taskId: null },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      ),
    });
    cleanups.push(async () => {
      await gateway.dispose({ deadlineAt: deadlineAt() });
      await new Promise<void>((resolve) => socketServer.close(() => resolve()));
      await new Promise<void>((resolve, reject) => {
        httpServer.close((error) =>
          error === undefined ? resolve() : reject(error),
        );
      }).catch(() => undefined);
    });

    const subscribed = await gateway.subscribe(
      { conversationId: "42", deadlineAt: deadlineAt() },
      { next: (update) => updates.push(update) },
    );
    expect(subscribed.ok).toBe(true);
    expect(
      updates
        .filter((update) => update.kind === "lifecycle.changed")
        .map((update) => update.lifecycle.status),
    ).toEqual(["connecting", "joining", "active"]);

    replayPending = true;
    serverSockets[0]!.disconnect(true);
    await vi.waitFor(() => expect(onSessionInvalid).toHaveBeenCalledOnce(), {
      timeout: 3_000,
    });
    await vi.waitFor(
      () => {
        const active = updates
          .filter(
            (update) =>
              update.kind === "lifecycle.changed" &&
              update.lifecycle.status === "active" &&
              update.lifecycle.reconnectAttempt === 1,
          )
          .at(-1);
        expect(active).toMatchObject({
          lifecycle: {
            recovery: {
              complete: true,
              cursor: "cursor-after-reconnect",
            },
          },
        });
      },
      { timeout: 3_000 },
    );
    expect(joinCount).toBe(2);
    expect(replayCount).toBe(1);
    expect(handshakeTokens).toEqual(["initial-token", "refreshed-token"]);
    const recoveringIndex = updates.findIndex(
      (update) =>
        update.kind === "lifecycle.changed" &&
        update.lifecycle.status === "recovering",
    );
    const replayIndex = updates.findIndex(
      (update) =>
        update.kind === "timeline.upsert" &&
        update.item.id === "message-missed-while-offline",
    );
    const recoveredActiveIndex = updates.findIndex(
      (update) =>
        update.kind === "lifecycle.changed" &&
        update.lifecycle.status === "active" &&
        update.lifecycle.reconnectAttempt === 1,
    );
    expect(recoveringIndex).toBeGreaterThan(-1);
    expect(replayIndex).toBeGreaterThan(recoveringIndex);
    expect(recoveredActiveIndex).toBeGreaterThan(replayIndex);
  });

  it("fails closed when the real Socket.IO join route returns a forbidden ack", async () => {
    const httpServer = createServer();
    const socketServer = new SocketIoServer(httpServer, {
      transports: ["websocket"],
    });
    socketServer.of("/chat").on("connection", (socket) => {
      socket.on(
        "join_conversation",
        (_payload: unknown, acknowledge: (value: unknown) => void) => {
          acknowledge({ statusCode: "403", message: "Forbidden" });
        },
      );
    });
    await new Promise<void>((resolve) => {
      httpServer.listen(0, "127.0.0.1", resolve);
    });
    const address = httpServer.address();
    if (address === null || typeof address === "string") {
      throw new Error("Socket.IO test server did not expose a TCP port");
    }
    const origin = `http://127.0.0.1:${address.port}`;
    const onSessionInvalid = vi.fn(async () => undefined);
    const updates: ChatUpdate[] = [];
    const gateway = createTFRobotChatGateway({
      baseUrl: origin,
      socketNamespaceUrl: `${origin}/chat`,
      messageCreatorProvider: () => ({ uid: "user-1", name: "User" }),
      sessionProvider: {
        getSession: () => ({ kind: "bearer", token: "short-lived-token" }),
        onSessionInvalid,
      },
      fetch: vi.fn(),
    });
    cleanups.push(async () => {
      await gateway.dispose({ deadlineAt: deadlineAt() });
      await new Promise<void>((resolve) => socketServer.close(() => resolve()));
      await new Promise<void>((resolve, reject) => {
        httpServer.close((error) =>
          error === undefined ? resolve() : reject(error),
        );
      }).catch(() => undefined);
    });

    await expect(
      gateway.subscribe(
        { conversationId: "42", deadlineAt: deadlineAt() },
        { next: (update) => updates.push(update) },
      ),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: "authorization", message: "Forbidden" },
    });
    await vi.waitFor(() => expect(onSessionInvalid).toHaveBeenCalledOnce());
    expect(updates).toEqual([]);
  });
});
