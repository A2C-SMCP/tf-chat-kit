# @turingfocus/chat-auth

## 0.15.2

## 0.15.1

## 0.15.0

## 0.14.0

### Minor Changes

- 129c39f: ManagerChatApp now connects to the active Robot's Interaction channel and renders questions in the current conversation. ManagerClient exposes connectForInteraction to acquire an action-scoped Robot session. Pass interactionClient={null} to disable the default connection or provide a host-owned client with its existing identity binding.

  Use the new useHasInteractionProvider hook to detect an existing Interaction boundary, including a disabled provider.

## 0.13.0

### Minor Changes

- f535556: Allow hosts to request explicit Robot session scopes through Manager, including action:execute for RemoteTool providers. Existing chat-only defaults remain unchanged.

## 0.12.1

### Patch Changes

- d655c82: Keep the account selection control visible at its container width and show a localized placeholder before an account is selected.

## 0.12.0

### Minor Changes

- 55b4248: Add an optional complete Manager chat interface with Chinese/English copy, compact conversation navigation, explicit identity/robot/platform selection and instance-scoped lifecycle handling.
- 55b4248: Clarify identity, organization, robot and platform context in the default Manager UI. Add consistent switch controls and preserve active chat and drafts while browsing or cancelling robot/platform candidates. Keep host-fixed platforms visible and distinguish account display names from organization IDs.

  Preserve the optional Manager organizationName field independently of account displayName, with safe ID fallbacks for missing organization names.

  Restore focus to the actual history/help navigation trigger in WebKit as well as Chromium.

## 0.12.0-next.1

### Minor Changes

- f7c1fa2: Clarify identity, organization, robot and platform context in the default Manager UI. Add consistent switch controls and preserve active chat and drafts while browsing or cancelling robot/platform candidates. Keep host-fixed platforms visible and distinguish account display names from organization IDs.

  Preserve the optional Manager organizationName field independently of account displayName, with safe ID fallbacks for missing organization names.

  Restore focus to the actual history/help navigation trigger in WebKit as well as Chromium.

## 0.12.0-next.0

### Minor Changes

- b4741c9: Add an optional complete Manager chat interface with Chinese/English copy, compact conversation navigation, explicit identity/robot/platform selection and instance-scoped lifecycle handling.

## 0.11.0

### Minor Changes

- d365933: Add an explicit routed-server Manager HTTP strategy for browser hosts. REST uses the robot path and exchanged Bearer directly, without the Front BFF. Requires an ingress that forwards prefixed chat requests and unauthenticated CORS preflight to Server. Align the Playground Manager path and independent consumers with this public contract.

## 0.10.0

### Minor Changes

- 9dc5b76: Add optional public Manager directory, validated connection resolution and robot token exchange, plus headless and React chat ownership adapters. Share the adapters with Playground and verify independent consumers against local HTTP/Socket.IO and browsers.

## 0.9.0

### Minor Changes

- 0a0be31: Verify persisted and renewed credentials against the server identity before
  committing a session. Add an injectable clock and on-demand refresh skew, validate
  credential records, and fence late refresh work and failed storage cleanup. A
  renewal strategy must support installing candidate sessions for identity checking;
  missing production refresh capability safely requires authentication.
- 0a0be31: Validate Manager authentication DTOs before committing credentials, verify selected
  and switched identities with the candidate session through `/auth/me`, and preserve
  structured errors without server-provided sensitive messages. Account choices can
  omit user IDs; onboarding exposes a user without inventing an account. Provide a
  Protocol-compatible session invalidation callback and cancellation checks.
- 0a0be31: Provide functional optional authentication UI with account and organization
  switching, logout, expired-session actions, loading/error/empty/capability states,
  keyboard interaction and host customization. Environment selection is opt-in and
  limited to host-approved environments; callbacks let the host replace clients.
  Keep subscriptions bound to externally owned clients and suppress callbacks and
  form cleanup from replaced or unmounted bindings.
- a8d22b1: Add the optional host-agnostic authentication package contract and layered
  entrypoints. Stateful transport, React bindings, and Ant Design UI behavior
  land in the follow-up implementation tasks.

### Patch Changes

- 0a0be31: Fence stale authentication credentials and persistence across login, account
  switching, logout, invalidation and disposal. SessionProvider only supplies a
  session committed by the current authentication generation.
