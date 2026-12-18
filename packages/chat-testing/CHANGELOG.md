# @turingfocus/chat-testing

## 0.15.2

### Patch Changes

- @turingfocus/chat-protocol@0.15.2

## 0.15.1

### Patch Changes

- Updated dependencies [71de735]
  - @turingfocus/chat-protocol@0.15.1

## 0.15.0

### Patch Changes

- @turingfocus/chat-protocol@0.15.0

## 0.14.0

### Patch Changes

- @turingfocus/chat-protocol@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [9c81d5b]
- Updated dependencies [f67cf28]
  - @turingfocus/chat-protocol@0.13.0

## 0.11.0

### Patch Changes

- Updated dependencies [d655c82]
  - @turingfocus/chat-protocol@0.11.0

## 0.10.1

### Patch Changes

- 4ff5ca5: Publish the complete stable core group above the interrupted 0.10.0 release, including compact chat controls, five-second recovery notices, and realtime and historical conversation failure cards. Ensure ordinary installs use the Protocol version containing the new failure API.
- Updated dependencies [4ff5ca5]
  - @turingfocus/chat-protocol@0.10.1

## 0.10.0

### Minor Changes

- 55b4248: Correlate user messages by the Server's elementId across POST receipts, realtime,
  history and cache, independently of author display and database persistence.
  Expose instance-local outgoing send observations with accepted, failed and unknown
  outcomes and render them outside the formal timeline. Preserve legacy Server
  compatibility and never replay sends from cache. Full POST promotion metadata and
  correlated business terminal states still require the Server contracts tracked in #141.

### Patch Changes

- Updated dependencies [1e43425]
- Updated dependencies [55b4248]
- Updated dependencies [55b4248]
  - @turingfocus/chat-protocol@0.10.0

## 0.10.0-next.5

### Patch Changes

- Updated dependencies [1e43425]
  - @turingfocus/chat-protocol@0.10.0-next.5

## 0.10.0-next.4

### Patch Changes

- @turingfocus/chat-protocol@0.10.0-next.4

## 0.10.0-next.3

### Minor Changes

- 473865d: Correlate user messages by the Server's elementId across POST receipts, realtime,
  history and cache, independently of author display and database persistence.
  Expose instance-local outgoing send observations with accepted, failed and unknown
  outcomes and render them outside the formal timeline. Preserve legacy Server
  compatibility and never replay sends from cache. Full POST promotion metadata and
  correlated business terminal states still require the Server contracts tracked in #141.

### Patch Changes

- Updated dependencies [473865d]
  - @turingfocus/chat-protocol@0.10.0-next.3

## 0.10.0-next.2

### Patch Changes

- Updated dependencies [ba54e24]
  - @turingfocus/chat-protocol@0.10.0-next.2

## 0.10.0-next.1

### Patch Changes

- @turingfocus/chat-protocol@0.10.0-next.1

## 0.10.0-next.0

### Patch Changes

- @turingfocus/chat-protocol@0.10.0-next.0

## 0.9.0

### Patch Changes

- @turingfocus/chat-protocol@0.9.0

## 0.8.4

### Patch Changes

- @turingfocus/chat-protocol@0.8.4

## 0.8.3

### Patch Changes

- @turingfocus/chat-protocol@0.8.3

## 0.8.2

### Patch Changes

- fdceb0a: Add an optional Headless RemoteTool provider with typed host handlers, registration acknowledgement, reconnect registration, bounded execution and cooperative cancellation. Report same-name registration conflicts explicitly. Add a built-in Ask User tool with conversation cards, draft preservation, validated answers and terminal feedback. Hosts supply trusted request-to-conversation routing; the current Server does not provide that routing automatically.
- 5b41649: Add bounded per-instance diagnostics with safe transport metadata and operation correlation. Reduce connection and cache notice interruptions, keep blocking failures visible, and provide scoped copyable diagnostics and local command failures without changing connection or cache authority.
- Updated dependencies [f1772a0]
- Updated dependencies [fdceb0a]
- Updated dependencies [5b41649]
  - @turingfocus/chat-protocol@0.8.2

## 0.8.1

### Patch Changes

- Updated dependencies [e3ba706]
  - @turingfocus/chat-protocol@0.8.1

## 0.8.0

### Minor Changes

- a83c4e3: Add host-agnostic attachment messages, conversation-scoped composer drafts,
  zero-extra-config TFRobot uploads, Ant Design file and long-paste interactions,
  and non-TFRobotFront consumer coverage.
- 358dd28: Add normalized tool presentations, host-injected resource and document ports, media and Markdown
  display, read-only code and terminal details, local event navigation and received-result inspection.
  Preserve existing transport and Ask User contracts and validate independent packed consumers.

### Patch Changes

- Updated dependencies [a83c4e3]
- Updated dependencies [358dd28]
  - @turingfocus/chat-protocol@0.8.0

## 0.7.0

### Minor Changes

- 93183e0: Add an explicit current TFRobotServer compatibility profile with validated legacy task IDs, same-session REST preflight, bounded best-effort reconnect rebase, and operable degraded lifecycle semantics while preserving the strict verified profile by default. Also add optional conversation rename and delete commands across Protocol, TFRobot Gateway, Runtime, React, Ant Design UI, testing, and the repository Playground, including active-snapshot retirement, an additive empty-state subscription, confirmation, and reserved-prefix cleanup guards.

### Patch Changes

- Updated dependencies [93183e0]
  - @turingfocus/chat-protocol@0.7.0

## 0.6.0

### Patch Changes

- 91a29e5: Add conversation lifecycle state, independently resolvable error occurrences,
  atomic TFRobot subscription handoff, acknowledged Socket.IO joins, verified
  reconnect recovery gating, and lifecycle-aware command controls.
- Updated dependencies [91a29e5]
  - @turingfocus/chat-protocol@0.6.0

## 0.5.0

### Patch Changes

- @turingfocus/chat-protocol@0.5.0

## 0.4.2

### Patch Changes

- @turingfocus/chat-protocol@0.4.2

## 0.4.1

### Patch Changes

- @turingfocus/chat-protocol@0.4.1

## 0.4.0

### Patch Changes

- @turingfocus/chat-protocol@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [2cff6fd]
  - @turingfocus/chat-protocol@0.3.0

## 0.2.0

### Minor Changes

- ce9d465: Expand the Memory Gateway with deterministic multi-conversation creation,
  pagination, per-conversation snapshots and subscriptions, and scriptable
  creation failures, holds, deadlines, disconnects, and disposal.
- ce9d465: Add host-agnostic conversation listing and creation commands with normalized
  input validation, backward-compatible Gateway support, and stable Runtime
  errors for unsupported, expired, invalid, and disposed operations.

### Patch Changes

- Updated dependencies [ce9d465]
  - @turingfocus/chat-protocol@0.2.0

## 0.1.0

### Minor Changes

- 2a42b41: Add a scriptable in-memory ChatGateway, normalized fixture factories, and framework-neutral Gateway and Runtime contract cases.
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
- ea06213: Add the instance-scoped TFRobotServer REST and Socket.IO Gateway with runtime DTO validation, short-lived SessionProvider authentication, normalized history/realtime/command mapping, deadline and stale-interrupt safety, reconnect and disposal ownership, unknown-event fallback, and credential redaction.

  Allow Gateway contract implementations to emit a subscribed-conversation run
  convergence update while recovering their original live subscription.

- 6c6ab42: Move the unpublished public package family to the verified `@turingfocus` npm organization.
- Updated dependencies [00d8daa]
- Updated dependencies [bc4606a]
- Updated dependencies [9547bea]
- Updated dependencies [6c6ab42]
  - @turingfocus/chat-protocol@0.1.0
