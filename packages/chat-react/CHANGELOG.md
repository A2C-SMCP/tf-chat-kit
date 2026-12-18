# @turingfocus/chat-react

## 0.15.2

### Patch Changes

- @turingfocus/chat-runtime@0.15.2

## 0.15.1

### Patch Changes

- Updated dependencies [71de735]
  - @turingfocus/chat-runtime@0.15.1

## 0.15.0

### Patch Changes

- @turingfocus/chat-runtime@0.15.0

## 0.14.0

### Minor Changes

- 129c39f: ManagerChatApp now connects to the active Robot's Interaction channel and renders questions in the current conversation. ManagerClient exposes connectForInteraction to acquire an action-scoped Robot session. Pass interactionClient={null} to disable the default connection or provide a host-owned client with its existing identity binding.

  Use the new useHasInteractionProvider hook to detect an existing Interaction boundary, including a disabled provider.

### Patch Changes

- @turingfocus/chat-runtime@0.14.0

## 0.13.0

### Minor Changes

- 9f8ad7a: Add the optional Interaction channel UI for `ask_colleague`: an instance-scoped `InteractionProvider` and hooks over the Runtime `InteractionClient`, a single-active Ant Design queue that consumes the Runtime EDF/active state, an interaction card supporting single-select, multi-select and free text, inline/modal display, read-only interaction history, and coexistence rules with the legacy `AskUserRemoteTool` and Gateway `pendingInteraction` paths. Existing hosts that do not inject an interaction client keep their current behavior.

### Patch Changes

- Updated dependencies [9c81d5b]
- Updated dependencies [f67cf28]
  - @turingfocus/chat-runtime@0.13.0

## 0.11.0

### Patch Changes

- Updated dependencies [d655c82]
  - @turingfocus/chat-runtime@0.11.0

## 0.10.1

### Patch Changes

- 4ff5ca5: Publish the complete stable core group above the interrupted 0.10.0 release, including compact chat controls, five-second recovery notices, and realtime and historical conversation failure cards. Ensure ordinary installs use the Protocol version containing the new failure API.
- Updated dependencies [4ff5ca5]
  - @turingfocus/chat-runtime@0.10.1

## 0.10.0

### Patch Changes

- Updated dependencies [1e43425]
- Updated dependencies [55b4248]
- Updated dependencies [55b4248]
  - @turingfocus/chat-runtime@0.10.0

## 0.10.0-next.5

### Patch Changes

- Updated dependencies [1e43425]
  - @turingfocus/chat-runtime@0.10.0-next.5

## 0.10.0-next.4

### Patch Changes

- @turingfocus/chat-runtime@0.10.0-next.4

## 0.10.0-next.3

### Patch Changes

- Updated dependencies [473865d]
  - @turingfocus/chat-runtime@0.10.0-next.3

## 0.10.0-next.2

### Patch Changes

- Updated dependencies [ba54e24]
  - @turingfocus/chat-runtime@0.10.0-next.2

## 0.10.0-next.1

### Patch Changes

- @turingfocus/chat-runtime@0.10.0-next.1

## 0.10.0-next.0

### Patch Changes

- @turingfocus/chat-runtime@0.10.0-next.0

## 0.9.0

### Patch Changes

- @turingfocus/chat-runtime@0.9.0

## 0.8.4

### Patch Changes

- @turingfocus/chat-runtime@0.8.4

## 0.8.3

### Patch Changes

- Updated dependencies [46dad86]
  - @turingfocus/chat-runtime@0.8.3

## 0.8.2

### Patch Changes

- fdceb0a: Add an optional Headless RemoteTool provider with typed host handlers, registration acknowledgement, reconnect registration, bounded execution and cooperative cancellation. Report same-name registration conflicts explicitly. Add a built-in Ask User tool with conversation cards, draft preservation, validated answers and terminal feedback. Hosts supply trusted request-to-conversation routing; the current Server does not provide that routing automatically.
- 5b41649: Add bounded per-instance diagnostics with safe transport metadata and operation correlation. Reduce connection and cache notice interruptions, keep blocking failures visible, and provide scoped copyable diagnostics and local command failures without changing connection or cache authority.
- Updated dependencies [fdceb0a]
- Updated dependencies [5b41649]
  - @turingfocus/chat-runtime@0.8.2

## 0.8.1

### Patch Changes

- a0dd631: Enable bounded, instance-local conversation caching by default, with cache-first display and server synchronization. Add optional scoped, versioned persistence and attachment revalidation ports, cache clearing and status subscriptions. Preserve the uncached path with `cache: false`; restored state does not grant live operation rights or automatically resend messages.
- e3ba706: Add safe resource error codes, neutral cancellation handling, and optional unified resource labels for loading, retry, open and download. Existing resource ports and host label dictionaries remain compatible. Resource copy now reaches attachments, Markdown and event details through the existing UI labels input.
- Updated dependencies [a0dd631]
- Updated dependencies [e3ba706]
  - @turingfocus/chat-runtime@0.8.1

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
  - @turingfocus/chat-runtime@0.8.0

## 0.7.0

### Minor Changes

- 93183e0: Add an explicit current TFRobotServer compatibility profile with validated legacy task IDs, same-session REST preflight, bounded best-effort reconnect rebase, and operable degraded lifecycle semantics while preserving the strict verified profile by default. Also add optional conversation rename and delete commands across Protocol, TFRobot Gateway, Runtime, React, Ant Design UI, testing, and the repository Playground, including active-snapshot retirement, an additive empty-state subscription, confirmation, and reserved-prefix cleanup guards.

### Patch Changes

- Updated dependencies [93183e0]
  - @turingfocus/chat-runtime@0.7.0

## 0.6.0

### Patch Changes

- Updated dependencies [91a29e5]
  - @turingfocus/chat-runtime@0.6.0

## 0.5.0

### Patch Changes

- @turingfocus/chat-runtime@0.5.0

## 0.4.2

### Patch Changes

- 6ad3504: Add an instance-scoped conversation workspace controller, an effect-owned React binding, and a managed Ant Design ChatWorkspace that owns conversation listing, creation, pagination, selection, retries, and async race handling while keeping Robot, endpoint, identity, and authentication policy host-owned.
- Updated dependencies [6ad3504]
  - @turingfocus/chat-runtime@0.4.2

## 0.4.1

### Patch Changes

- @turingfocus/chat-runtime@0.4.1

## 0.4.0

### Patch Changes

- @turingfocus/chat-runtime@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [2cff6fd]
  - @turingfocus/chat-runtime@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [ce9d465]
  - @turingfocus/chat-runtime@0.2.0

## 0.1.0

### Minor Changes

- c6d758e: Add unstyled React providers and selective ChatClient hooks with explicit
  host-owned and provider-owned lifecycle semantics.

### Patch Changes

- 9547bea: Adopt the MIT license, npm public registry metadata, and GitHub source provenance for all packages.
- 6c6ab42: Move the unpublished public package family to the verified `@turingfocus` npm organization.
- Updated dependencies [bc4606a]
- Updated dependencies [9547bea]
- Updated dependencies [d8ef113]
- Updated dependencies [6c6ab42]
  - @turingfocus/chat-runtime@0.1.0
