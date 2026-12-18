# @turingfocus/chat-ui-antd

## 0.15.2

### Patch Changes

- @turingfocus/chat-protocol@0.15.2
- @turingfocus/chat-react@0.15.2

## 0.15.1

### Patch Changes

- 0517894: Compact default chat metadata: place message times beside content, preserve custom authors and full timestamps on focus/tap, remove final Markdown spacing, move compact workspace display controls into its toolbar, and consolidate detail/history/error metadata. Composer shortcut instructions remain accessible from the input and send tooltip. No protocol, credential, or command behavior changes.
- 71de735: Keep existing conversation history readable when the TFRobot status endpoint temporarily fails or times out, and recover missed history on reconnect during the outage. Mark the run status as unavailable, pause sending and interrupting until a valid status is observed, and offer a retry in the default conversation view.
- Updated dependencies [71de735]
  - @turingfocus/chat-protocol@0.15.1
  - @turingfocus/chat-react@0.15.1

## 0.15.0

### Minor Changes

- d92fe36: Support newest-first conversation pagination in the TFRobot Gateway and custom list ordering in ChatCompactWorkspace. ManagerChatApp starts with the most recently updated conversations, appends older ones when loading more, and reorders loaded rows when their update timestamps change. Direct Gateway callers keep oldest-first pagination by default.

### Patch Changes

- 4dee65c: Connect Manager chat providers to a robot-scoped attachment uploader and dispose uploads when the connection changes. Support clipboard images, file selection and attachment-only first messages in the compact workspace, and explain unavailable image paste.

  Manager uploads use the TFRobotServer chat attachment endpoint with the existing chat:send scope. Direct uploader callers keep the dashboard endpoint by default.

- f8e3523: Measure long intermediate output before the browser paints it so scrolling past
  remounted output keeps the chat timeline stable.
  - @turingfocus/chat-protocol@0.15.0
  - @turingfocus/chat-react@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [129c39f]
  - @turingfocus/chat-react@0.14.0
  - @turingfocus/chat-protocol@0.14.0

## 0.13.0

### Minor Changes

- 9f8ad7a: Add the optional Interaction channel UI for `ask_colleague`: an instance-scoped `InteractionProvider` and hooks over the Runtime `InteractionClient`, a single-active Ant Design queue that consumes the Runtime EDF/active state, an interaction card supporting single-select, multi-select and free text, inline/modal display, read-only interaction history, and coexistence rules with the legacy `AskUserRemoteTool` and Gateway `pendingInteraction` paths. Existing hosts that do not inject an interaction client keep their current behavior.

### Patch Changes

- Updated dependencies [9c81d5b]
- Updated dependencies [f67cf28]
- Updated dependencies [9f8ad7a]
  - @turingfocus/chat-protocol@0.13.0
  - @turingfocus/chat-react@0.13.0

## 0.11.0

### Minor Changes

- d655c82: Render LLM event content as safe intermediate Markdown and hide empty successful output by default. Preserve optional generatedTexts compatibility, event identity, host renderer overrides, and sanitized display-only cache projections; no new Server field is required.
- d655c82: Default conversation interfaces to product UI. Enable developer diagnostics explicitly with debug, including loading/error states; preserve user-facing errors and recovery actions. Playground Manager now consumes the public ManagerChatApp with an explicit 60 second request budget. Auto / Split / Modal selection remains visible by default and can be hidden independently with showEventDetailModeSelector. Event cards replace the separate arrow column with a hover/focus detail icon, keep keyboard access, and do not open details while selecting text.

  Simplify intermediate messages, collapse rendered content taller than five lines to a three-line preview, shorten event timeline times while keeping full timestamps in details, and use the available width for assistant messages.

### Patch Changes

- d655c82: Let Manager chat content follow the host width by default. Add optional contentMaxWidth to constrain both the welcome and conversation views without replacing the active connection or draft.
- Updated dependencies [d655c82]
  - @turingfocus/chat-protocol@0.11.0
  - @turingfocus/chat-react@0.11.0

## 0.10.1

### Patch Changes

- 4ff5ca5: Publish the complete stable core group above the interrupted 0.10.0 release, including compact chat controls, five-second recovery notices, and realtime and historical conversation failure cards. Ensure ordinary installs use the Protocol version containing the new failure API.
- Updated dependencies [4ff5ca5]
  - @turingfocus/chat-protocol@0.10.1
  - @turingfocus/chat-react@0.10.1

## 0.10.0

### Minor Changes

- 1e43425: Display realtime and persisted conversation failures with safe business explanations and authoritative original text. Allow users to restore text into the composer with overwrite confirmation, without resending or treating conversation errors as current-run outcomes. Legacy transports without shared error identities retain separate realtime observations and history records.
- 55b4248: Compact default chat controls into accessible icon buttons and a dropdown menu. Show the assistant and platform badge on one compact row, with the conversation title and 28px actions on the next; long names expose their complete text in tooltips. Keep assistant and platform summaries read-only and move their switch actions into the menu. The compact organization header is read-only, with organization switching available through account settings. Hosts can append actions through the optional compact workspace moreActions prop. Conversation creation still derives its required title from the first message without asking the user to enter a name.
- 55b4248: Reconcile mutable author names and avatars independently from current-server user-message identity. Keep historical author updates across cache reads, pagination, concurrent loads and reconnects without overwriting newer message content. Add optional message provenance and author-only recovery updates. Preserve unassociated provisional messages and show them in an expandable review section in the default UI; never alias different user IDs or claim complete current-server recovery.
- 55b4248: Add an optional complete Manager chat interface with Chinese/English copy, compact conversation navigation, explicit identity/robot/platform selection and instance-scoped lifecycle handling.
- 55b4248: Correlate user messages by the Server's elementId across POST receipts, realtime,
  history and cache, independently of author display and database persistence.
  Expose instance-local outgoing send observations with accepted, failed and unknown
  outcomes and render them outside the formal timeline. Preserve legacy Server
  compatibility and never replay sends from cache. Full POST promotion metadata and
  correlated business terminal states still require the Server contracts tracked in #141.

### Patch Changes

- 55b4248: Clarify identity, organization, robot and platform context in the default Manager UI. Add consistent switch controls and preserve active chat and drafts while browsing or cancelling robot/platform candidates. Keep host-fixed platforms visible and distinguish account display names from organization IDs.

  Preserve the optional Manager organizationName field independently of account displayName, with safe ID fallbacks for missing organization names.

  Restore focus to the actual history/help navigation trigger in WebKit as well as Chromium.

- 55b4248: Hide the best-effort connection recovery status after five seconds using the existing recovery notice timing and accessibility behavior.
- Updated dependencies [1e43425]
- Updated dependencies [55b4248]
- Updated dependencies [55b4248]
  - @turingfocus/chat-protocol@0.10.0
  - @turingfocus/chat-react@0.10.0

## 0.10.0-next.5

### Minor Changes

- 1e43425: Display realtime and persisted conversation failures with safe business explanations and authoritative original text. Allow users to restore text into the composer with overwrite confirmation, without resending or treating conversation errors as current-run outcomes. Legacy transports without shared error identities retain separate realtime observations and history records.

### Patch Changes

- 55b4248: Hide the best-effort connection recovery status after five seconds using the existing recovery notice timing and accessibility behavior.
- Updated dependencies [1e43425]
  - @turingfocus/chat-protocol@0.10.0-next.5
  - @turingfocus/chat-react@0.10.0-next.5

## 0.10.0-next.4

### Minor Changes

- 61976ab: Compact default chat controls into accessible icon buttons and a dropdown menu. Show the assistant and platform badge on one compact row, with the conversation title and 28px actions on the next; long names expose their complete text in tooltips. Keep assistant and platform summaries read-only and move their switch actions into the menu. The compact organization header is read-only, with organization switching available through account settings. Hosts can append actions through the optional compact workspace moreActions prop. Conversation creation still derives its required title from the first message without asking the user to enter a name.

### Patch Changes

- @turingfocus/chat-protocol@0.10.0-next.4
- @turingfocus/chat-react@0.10.0-next.4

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
  - @turingfocus/chat-react@0.10.0-next.3

## 0.10.0-next.2

### Minor Changes

- ba54e24: Reconcile mutable author names and avatars independently from current-server user-message identity. Keep historical author updates across cache reads, pagination, concurrent loads and reconnects without overwriting newer message content. Add optional message provenance and author-only recovery updates. Preserve unassociated provisional messages and show them in an expandable review section in the default UI; never alias different user IDs or claim complete current-server recovery.

### Patch Changes

- f7c1fa2: Clarify identity, organization, robot and platform context in the default Manager UI. Add consistent switch controls and preserve active chat and drafts while browsing or cancelling robot/platform candidates. Keep host-fixed platforms visible and distinguish account display names from organization IDs.

  Preserve the optional Manager organizationName field independently of account displayName, with safe ID fallbacks for missing organization names.

  Restore focus to the actual history/help navigation trigger in WebKit as well as Chromium.

- Updated dependencies [ba54e24]
  - @turingfocus/chat-protocol@0.10.0-next.2
  - @turingfocus/chat-react@0.10.0-next.2

## 0.10.0-next.1

### Minor Changes

- b4741c9: Add an optional complete Manager chat interface with Chinese/English copy, compact conversation navigation, explicit identity/robot/platform selection and instance-scoped lifecycle handling.

### Patch Changes

- @turingfocus/chat-protocol@0.10.0-next.1
- @turingfocus/chat-react@0.10.0-next.1

## 0.10.0-next.0

### Patch Changes

- @turingfocus/chat-protocol@0.10.0-next.0
- @turingfocus/chat-react@0.10.0-next.0

## 0.9.0

### Patch Changes

- @turingfocus/chat-protocol@0.9.0
- @turingfocus/chat-react@0.9.0

## 0.8.4

### Patch Changes

- @turingfocus/chat-protocol@0.8.4
- @turingfocus/chat-react@0.8.4

## 0.8.3

### Patch Changes

- @turingfocus/chat-protocol@0.8.3
- @turingfocus/chat-react@0.8.3

## 0.8.2

### Patch Changes

- bf2963d: Change the default composer behavior to Enter for a newline and Ctrl+Enter to send on every platform, including macOS. Cmd+Enter does not send. Hosts that need Enter-to-send must explicitly set `sendShortcut="enter"`; Ctrl+Enter also sends in that mode, while Shift+Enter always inserts a newline.

  Expose `sendShortcut` through ChatComposer, ChatConversationView and ChatWorkspace's conversationViewProps, with localized accessible hints. Preserve drafts and attachments when switching modes. Protect IME composition and its final keydown boundary, suppress repeated shortcuts, and share upload/in-flight guards between keyboard and button submissions.

  Release decision: ship this explicitly approved default-interaction change in 0.8.2. The patch version does not imply that the default shortcut is unchanged; existing hosts must opt into `sendShortcut="enter"` to preserve Enter-to-send.

- fdceb0a: Add an optional Headless RemoteTool provider with typed host handlers, registration acknowledgement, reconnect registration, bounded execution and cooperative cancellation. Report same-name registration conflicts explicitly. Add a built-in Ask User tool with conversation cards, draft preservation, validated answers and terminal feedback. Hosts supply trusted request-to-conversation routing; the current Server does not provide that routing automatically.
- 5b41649: Add bounded per-instance diagnostics with safe transport metadata and operation correlation. Reduce connection and cache notice interruptions, keep blocking failures visible, and provide scoped copyable diagnostics and local command failures without changing connection or cache authority.
- Updated dependencies [f1772a0]
- Updated dependencies [fdceb0a]
- Updated dependencies [5b41649]
  - @turingfocus/chat-protocol@0.8.2
  - @turingfocus/chat-react@0.8.2

## 0.8.1

### Patch Changes

- a0dd631: Enable bounded, instance-local conversation caching by default, with cache-first display and server synchronization. Add optional scoped, versioned persistence and attachment revalidation ports, cache clearing and status subscriptions. Preserve the uncached path with `cache: false`; restored state does not grant live operation rights or automatically resend messages.
- 4f32743: Allow connection notices, conversation errors and run failures to be dismissed in the chat UI. Restore notices for changed connection states, new errors and conversation switches without changing runtime state.
- e3ba706: Add safe resource error codes, neutral cancellation handling, and optional unified resource labels for loading, retry, open and download. Existing resource ports and host label dictionaries remain compatible. Resource copy now reaches attachments, Markdown and event details through the existing UI labels input.
- a2d7ab0: Remove the conversation event navigation toolbar, including its slider, counter, and navigation
  buttons. Event details remain accessible by selecting events in the timeline.
- Updated dependencies [a0dd631]
- Updated dependencies [e3ba706]
  - @turingfocus/chat-react@0.8.1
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
  - @turingfocus/chat-react@0.8.0

## 0.7.0

### Minor Changes

- 93183e0: Add an explicit current TFRobotServer compatibility profile with validated legacy task IDs, same-session REST preflight, bounded best-effort reconnect rebase, and operable degraded lifecycle semantics while preserving the strict verified profile by default. Also add optional conversation rename and delete commands across Protocol, TFRobot Gateway, Runtime, React, Ant Design UI, testing, and the repository Playground, including active-snapshot retirement, an additive empty-state subscription, confirmation, and reserved-prefix cleanup guards.

### Patch Changes

- Updated dependencies [93183e0]
  - @turingfocus/chat-protocol@0.7.0
  - @turingfocus/chat-react@0.7.0

## 0.6.0

### Minor Changes

- 91a29e5: Add conversation lifecycle state, independently resolvable error occurrences,
  atomic TFRobot subscription handoff, acknowledged Socket.IO joins, verified
  reconnect recovery gating, and lifecycle-aware command controls.

### Patch Changes

- Updated dependencies [91a29e5]
  - @turingfocus/chat-protocol@0.6.0
  - @turingfocus/chat-react@0.6.0

## 0.5.0

### Minor Changes

- c22f4c9: Add compact navigation mode to `ChatUiShell` (inline conversation title, new-conversation trigger, and history dropdown that reuses the workspace's loading/paging/error/selection handling) and make `sendTextDtoSchema.taskId` optional so accepted TFRobot responses without a `taskId` no longer report a false validation error.

### Patch Changes

- @turingfocus/chat-protocol@0.5.0
- @turingfocus/chat-react@0.5.0

## 0.4.2

### Patch Changes

- 6ad3504: Add an instance-scoped conversation workspace controller, an effect-owned React binding, and a managed Ant Design ChatWorkspace that owns conversation listing, creation, pagination, selection, retries, and async race handling while keeping Robot, endpoint, identity, and authentication policy host-owned.
- Updated dependencies [6ad3504]
  - @turingfocus/chat-react@0.4.2
  - @turingfocus/chat-protocol@0.4.2

## 0.4.1

### Patch Changes

- @turingfocus/chat-protocol@0.4.1
- @turingfocus/chat-react@0.4.1

## 0.4.0

### Patch Changes

- @turingfocus/chat-protocol@0.4.0
- @turingfocus/chat-react@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [2cff6fd]
  - @turingfocus/chat-protocol@0.3.0
  - @turingfocus/chat-react@0.3.0

## 0.2.0

### Minor Changes

- 8cd29c9: Add compact event rows, safe shared event details, and responsive split or modal detail modes with controlled and uncontrolled selection APIs.
- 8bc0f44: Add an accessible, pointer- and keyboard-resizable event-detail split with
  controlled and uncontrolled ratio APIs, while keeping persistence owned by the
  host application.
- 8bc0f44: Place the active-run interrupt action beside the composer send button and hide it when no run is in progress. Add optional composer interrupt configuration and allow standalone run-status views to suppress their interrupt button.

### Patch Changes

- Updated dependencies [ce9d465]
  - @turingfocus/chat-protocol@0.2.0
  - @turingfocus/chat-react@0.2.0

## 0.1.0

### Minor Changes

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

- c940089: Add the composable Ant Design chat shell, controlled virtualized conversation
  list, virtualized timeline, text composer, run interruption controls, smart
  scrolling, and extensible error-isolated renderers with safe unknown-event
  fallbacks. Command outcomes are scoped to their conversation and Run, while a
  null renderer override explicitly selects the safe fallback. Drafts, pending
  commands, and scroll state are also isolated across ChatClient replacement.
  Each command failure has a single presentation owner and failed send drafts are
  retained. Packed consumers verify the Ant Design 5.23.4 floor and current
  5.29.x line.

### Patch Changes

- 9547bea: Adopt the MIT license, npm public registry metadata, and GitHub source provenance for all packages.
- 6c6ab42: Move the unpublished public package family to the verified `@turingfocus` npm organization.
- Updated dependencies [00d8daa]
- Updated dependencies [c6d758e]
- Updated dependencies [bc4606a]
- Updated dependencies [9547bea]
- Updated dependencies [6c6ab42]
  - @turingfocus/chat-protocol@0.1.0
  - @turingfocus/chat-react@0.1.0
