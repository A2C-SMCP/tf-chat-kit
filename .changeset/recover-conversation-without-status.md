---
"@turingfocus/chat-protocol": patch
"@turingfocus/chat-gateway-tfrobot": patch
"@turingfocus/chat-runtime": patch
"@turingfocus/chat-ui-antd": patch
---

Keep existing conversation history readable when the TFRobot status endpoint temporarily fails. Mark the run status as unavailable, pause sending and interrupting until a valid status is observed, and offer a retry in the default conversation view.
