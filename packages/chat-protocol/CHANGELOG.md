# @turingfocus/chat-protocol

## 0.15.2

## 0.15.1

### Patch Changes

- 71de735: Keep existing conversation history readable when the TFRobot status endpoint temporarily fails or times out, and recover missed history on reconnect during the outage. Mark the run status as unavailable, pause sending and interrupting until a valid status is observed, and offer a retry in the default conversation view.

## 0.15.0

## 0.14.0

## 0.13.0

### Minor Changes

- 9c81d5b: Add the Interaction channel core for `ask_colleague`: protocol wire models and transport ports, a single-owner interaction sub-protocol on the shared `/remote-tool` transport, an instance-scoped Runtime `InteractionClient` with EDF queueing, snapshot reconciliation, ack handling and queue bounds, and explicit interaction-only/combined factories. RemoteTool behavior and `/chat` events are unchanged.

### Patch Changes

- f67cf28: Interaction core follow-ups: interaction-specific retry that re-handshakes the shared namespace and re-registers RemoteTool, namespace trailing-slash normalization, legacy `supportsAskUserAdapter` restricted to the Bundle, ack timeout aligned to the 60s transport budget, closed answered metadata backfill, shared tool-name normalization, and additional recovery/cleanup coverage.

## 0.11.0

### Minor Changes

- d655c82: Render LLM event content as safe intermediate Markdown and hide empty successful output by default. Preserve optional generatedTexts compatibility, event identity, host renderer overrides, and sanitized display-only cache projections; no new Server field is required.

## 0.10.1

### Patch Changes

- 4ff5ca5: Publish the complete stable core group above the interrupted 0.10.0 release, including compact chat controls, five-second recovery notices, and realtime and historical conversation failure cards. Ensure ordinary installs use the Protocol version containing the new failure API.

## 0.10.0

### Minor Changes

- 1e43425: Display realtime and persisted conversation failures with safe business explanations and authoritative original text. Allow users to restore text into the composer with overwrite confirmation, without resending or treating conversation errors as current-run outcomes. Legacy transports without shared error identities retain separate realtime observations and history records.
- 55b4248: Reconcile mutable author names and avatars independently from current-server user-message identity. Keep historical author updates across cache reads, pagination, concurrent loads and reconnects without overwriting newer message content. Add optional message provenance and author-only recovery updates. Preserve unassociated provisional messages and show them in an expandable review section in the default UI; never alias different user IDs or claim complete current-server recovery.
- 55b4248: Correlate user messages by the Server's elementId across POST receipts, realtime,
  history and cache, independently of author display and database persistence.
  Expose instance-local outgoing send observations with accepted, failed and unknown
  outcomes and render them outside the formal timeline. Preserve legacy Server
  compatibility and never replay sends from cache. Full POST promotion metadata and
  correlated business terminal states still require the Server contracts tracked in #141.

## 0.10.0-next.5

### Minor Changes

- 1e43425: Display realtime and persisted conversation failures with safe business explanations and authoritative original text. Allow users to restore text into the composer with overwrite confirmation, without resending or treating conversation errors as current-run outcomes. Legacy transports without shared error identities retain separate realtime observations and history records.

## 0.10.0-next.4

## 0.10.0-next.3

### Minor Changes

- 473865d: Correlate user messages by the Server's elementId across POST receipts, realtime,
  history and cache, independently of author display and database persistence.
  Expose instance-local outgoing send observations with accepted, failed and unknown
  outcomes and render them outside the formal timeline. Preserve legacy Server
  compatibility and never replay sends from cache. Full POST promotion metadata and
  correlated business terminal states still require the Server contracts tracked in #141.

## 0.10.0-next.2

### Minor Changes

- ba54e24: Reconcile mutable author names and avatars independently from current-server user-message identity. Keep historical author updates across cache reads, pagination, concurrent loads and reconnects without overwriting newer message content. Add optional message provenance and author-only recovery updates. Preserve unassociated provisional messages and show them in an expandable review section in the default UI; never alias different user IDs or claim complete current-server recovery.

## 0.10.0-next.1

## 0.10.0-next.0

## 0.9.0

## 0.8.4

## 0.8.3

## 0.8.2

### Patch Changes

- f1772a0: Avoid JavaScriptCore stalls when redacting long tool output by scanning embedded
  credential parameters without regexp backtracking, preserving credential removal
  and non-sensitive text.
- fdceb0a: Add an optional Headless RemoteTool provider with typed host handlers, registration acknowledgement, reconnect registration, bounded execution and cooperative cancellation. Report same-name registration conflicts explicitly. Add a built-in Ask User tool with conversation cards, draft preservation, validated answers and terminal feedback. Hosts supply trusted request-to-conversation routing; the current Server does not provide that routing automatically.
- 5b41649: Add bounded per-instance diagnostics with safe transport metadata and operation correlation. Reduce connection and cache notice interruptions, keep blocking failures visible, and provide scoped copyable diagnostics and local command failures without changing connection or cache authority.

## 0.8.1

### Patch Changes

- e3ba706: Add safe resource error codes, neutral cancellation handling, and optional unified resource labels for loading, retry, open and download. Existing resource ports and host label dictionaries remain compatible. Resource copy now reaches attachments, Markdown and event details through the existing UI labels input.

## 0.8.0

### Minor Changes

- a83c4e3: Add host-agnostic attachment messages, conversation-scoped composer drafts,
  zero-extra-config TFRobot uploads, Ant Design file and long-paste interactions,
  and non-TFRobotFront consumer coverage.
- 358dd28: Add normalized tool presentations, host-injected resource and document ports, media and Markdown
  display, read-only code and terminal details, local event navigation and received-result inspection.
  Preserve existing transport and Ask User contracts and validate independent packed consumers.

## 0.7.0

### Minor Changes

- 93183e0: Add an explicit current TFRobotServer compatibility profile with validated legacy task IDs, same-session REST preflight, bounded best-effort reconnect rebase, and operable degraded lifecycle semantics while preserving the strict verified profile by default. Also add optional conversation rename and delete commands across Protocol, TFRobot Gateway, Runtime, React, Ant Design UI, testing, and the repository Playground, including active-snapshot retirement, an additive empty-state subscription, confirmation, and reserved-prefix cleanup guards.

## 0.6.0

### Minor Changes

- 91a29e5: Add conversation lifecycle state, independently resolvable error occurrences,
  atomic TFRobot subscription handoff, acknowledged Socket.IO joins, verified
  reconnect recovery gating, and lifecycle-aware command controls.

## 0.5.0

## 0.4.2

## 0.4.1

## 0.4.0

## 0.3.0

### Minor Changes

- 2cff6fd: Handle TFRobot event transitions whose per-transition timestamps change without treating them as conflicting immutable event metadata.

  `AgentEventTransitionPayload.createdAt` is now optional. Gateway consumers that
  read this field directly must handle `undefined`; Runtime derives a stable event
  creation time from the first accepted transition when the transport omits it.

## 0.2.0

### Minor Changes

- ce9d465: Add host-agnostic conversation listing and creation commands with normalized
  input validation, backward-compatible Gateway support, and stable Runtime
  errors for unsupported, expired, invalid, and disposed operations.

## 0.1.0

### Minor Changes

- 00d8daa: Add normalized received-message and event-transition models, runtime schemas, stable timeline identity and ordering, sanitized raw data, and host-agnostic Gateway and SessionProvider contracts.
- bc4606a: Add conversation-scoped Ask User request, answer, result, capability, update,
  and optional Gateway contracts. Runtime now protects answers against stale
  requests, invalid question/value combinations, conversation switches,
  replacement requests (including new immutable revisions that reuse an ID), and
  disposal. Answers and acknowledgements carry the request revision end to end,
  and Runtime prevents delayed updates from reviving recently retired revisions,
  while the memory Gateway exposes deterministic interaction controls.

  Normalize historical TFRobot Ask User Tool results without enabling the unsafe
  live remote-tool route. Add sanitized GFM Markdown, explicit failed-event
  presentation, bounded normalized Tool-result and Ask User history rendering,
  and a controlled Ant Design Ask User form with per-question host discussion
  callbacks, index-isolated form state, request-scoped failures, and per-renderer
  failure isolation. Protocol-wide question, option, answer, ID, and text budgets
  bound pending interactions from every Gateway.

### Patch Changes

- 9547bea: Adopt the MIT license, npm public registry metadata, and GitHub source provenance for all packages.
- 6c6ab42: Move the unpublished public package family to the verified `@turingfocus` npm organization.
