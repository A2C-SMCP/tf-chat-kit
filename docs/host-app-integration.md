# 在宿主 App 中接入 Chat Kit

## 共享聊天与 RemoteTool 连接（#167）

本入口随 #167 的 Minor Changeset 发布。需要同时聊天与执行宿主工具时，可显式共享底层
WebSocket。使用已解析的 RobotServer origin 和 Socket 路径，两个客户端的 namespace
地址及 socketPath 必须与共享上下文匹配；不匹配会报错，不会另建连接。

```ts
import {
  createTFRobotChatClient,
  createTFRobotRemoteToolClient,
  createTFRobotSocketConnection,
} from "@turingfocus/chat-kit/headless";

const connection = createTFRobotSocketConnection({
  serverUrl: robotServerOrigin,
  socketPath,
});
const chat = createTFRobotChatClient({
  ...chatOptions,
  socketFactory: connection.socketFactory,
});
const tools = createTFRobotRemoteToolClient({
  ...toolOptions,
  socketFactory: connection.socketFactory,
});
tools.start();
// 正常使用 chat；两方可按需要分别释放。
tools.dispose();
await chat.dispose({ deadlineAt: Date.now() + 10_000 });
connection.dispose();
```

构造上下文不会连接网络或读取凭据。两方分别通过各自 SessionProvider 取得认证材料，
可以使用不同 scope 的短期 Token；上下文本身不判定业务身份。宿主须为每个身份、Robot
创建独立上下文，身份切换时同时释放旧客户端和上下文。

单独使用任一客户端都可工作。工具释放不关闭仍在线的聊天，聊天释放不注销工具。
最后一个活动 namespace 断开后底层连接关闭；未 dispose 的上下文可再次接入新客户端。
已 dispose 的客户端不复活，工具重注册通过创建新 Provider 完成。React 接入沿用
`createTFRobotChatClientFactory` 的 socketFactory 选项。

每个上下文同一 namespace 同时只允许一个所有者，聊天内部会话租约仍由 Gateway 管理；
多个独立 ChatClient 或 Provider 需要分别创建上下文，避免抢占认证或监听器。
普通网络故障会同时影响共享链路上的通道，由同一个 Manager 重连后各自恢复；
单方认证拒绝或工具注册冲突只影响该 namespace。整体 `connection.dispose()` 为终止操作，
会关闭所有通道、结束在途工作并禁止重新连接。建议先释放子客户端，再释放上下文。

未注入共享 socketFactory 时，原有独立连接接法保持不变。

工具 CONNECT 已发送后若认证超时，SDK 会保留必要的握手清理，消费迟到结果后再接入新
所有者；对端始终不答复时重试仍会超时，聊天继续可用。当前兼容目标为 TFRobotServer 的
Python Socket.IO 实现；Node Socket.IO 的立即 namespace 重入差异和实际协议探针结果见
[#167 验证记录](baselines/issue-167/verification.md)。

## 服务端消息身份与发送记录（#141）

支持正式 `elementId` 的 Server 会由 Gateway 映射为 `Message.serverMessageId`；同一会话的
实时、历史及缓存按该身份合并，不再依赖作者、正文或时间戳配对。`Message.id` 仍是显示键，
`provenance.kind="persisted"` 仍表示数据库事实，拥有服务端身份不等于已经持久化。
没有 `elementId` 的旧 Server 保留 current-server 兼容行为，verified 档位不启用旧启发式。

`ChatSnapshot.outgoingMessages` 是 Runtime 的实例内发送观察，独立于正式 timeline。
它包含本地记录 id、正文、附件数量及 `sending / accepted / failed / unknown` 状态；
POST 返回身份后显示 accepted，接收匹配的实时或历史 Message 后消解该记录。
缺少正式消息 DTO/服务器时间时不制造时间线消息。网络异常或超时显示 unknown，不自动重发。
自定义 UI 通过已有 snapshot hooks 订阅；可调用 `client.dismissOutgoingMessage(id)` 关闭
非 sending 记录，该操作不会取消 Server 命令或重新发送。默认 UI 提供相同操作。

这些发送记录不进入内存/磁盘会话缓存；切换会话或释放实例后迟到回执不能复活旧记录。
缓存恢复只提供显示信息，不能授权操作或提升 recovery 保证。

本能力尚未发布。POST 立即生成正式消息所需的权威元数据，以及按消息关联的撤回/繁忙终态
仍由 TFRS-599 协调；当前不解析助手提示文字或从历史缺失推断终态，不承诺真实 Word UAT 已通过。

本文面向负责 Web、Office Add-in、Tauri 或其他宿主 App 的开发者，说明如何把 Chat Kit 接入现有应用。所有普通宿主安装同一个 `@turingfocus/chat-kit` 门面包，再按技术栈选择 Headless、React 或 Ant Design 入口。默认示例使用 **React 18 + Ant Design 5 + TFRobotServer Gateway**。

接入完成后，宿主应当能够：

- 查询和切换会话；
- 加载历史消息并接收实时更新；
- 发送文本或附件、无损收纳长文本粘贴、展示 Run 状态并中断可中断的 Run；
- 在路由切换、账号切换或组件卸载时释放 HTTP、Socket 和订阅资源；
- 继续由宿主管理登录、Token 刷新、路由、主题、国际化和平台能力。

## 1. 先选择接入层级

| 需求                    | 安装包     | 导入入口                           | 说明                          |
| ----------------------- | ---------- | ---------------------------------- | ----------------------------- |
| 直接使用成品聊天界面    | `chat-kit` | `@turingfocus/chat-kit` 或 `/antd` | 推荐的大多数 React 宿主接法   |
| 使用宿主自己的 React UI | `chat-kit` | `@turingfocus/chat-kit/react`      | 通过 hooks 读取状态和执行命令 |
| 非 React 或纯 Headless  | `chat-kit` | `@turingfocus/chat-kit/headless`   | 直接订阅 `ChatClient`         |
| 接入非 TFRobot 后端     | `chat-kit` | `/headless`，按需再使用 `/react`   | 由宿主实现 `ChatGateway`      |

各层的依赖方向如下：

```text
普通宿主页面
  └─ chat-kit（默认单入口）
       ├─ chat-ui-antd -> chat-react -> chat-runtime -> chat-protocol
       └─ chat-gateway-tfrobot ----------------------> chat-protocol

Headless 与 React 子路径不会加载更高层 UI 模块；需要严格最小安装树的高级消费者仍可直接使用叶子包。
```

Chat Kit 不读取宿主的 Router、全局 Store 或登录状态。所有宿主能力都通过构造参数、Provider 或回调显式注入。

### 1.1 宿主与 Chat Kit 的责任边界

| 接入方式                 | 宿主负责                                                                | Chat Kit 负责                                                      |
| ------------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 使用 TFRobot Gateway     | 登录与 Token、服务端点和 Robot 路由、消息创建者、实例生命周期、错误上报 | DTO 校验与映射、实时订阅、事件 transition 合并、状态推导和冲突检测 |
| 使用宿主自己的 UI        | 从 `ChatClient` 快照渲染界面，通过公开命令执行操作                      | 提供规范化、不可变的会话、时间轴、Run、能力和错误状态              |
| 实现自定义 `ChatGateway` | 将后端数据映射为 Protocol，并保证 ID、时间和不可变事件元数据语义正确    | Runtime 按公开 Protocol 去重、排序、合并并发布一致快照             |

使用官方 `@turingfocus/chat-gateway-tfrobot` 时，宿主不应再直接订阅 RobotServer 原始事件，也不应在全局 Store 中维护第二份事件或 transition 聚合逻辑。宿主只消费 `ChatClient` 快照；HTTP/Socket DTO 的兼容处理属于 Gateway 和 Runtime。

## 2. 环境和依赖

公共包是 ESM 包。宿主构建工具需要支持 ESM。门面中的 peer dependency 是可选声明，具体入口要求如下：

- `/headless`：不要求 React、ReactDOM 或 Ant Design。
- `/react`：React `>=18.2.0 <19.0.0`。
- 根入口或 `/antd`：React/ReactDOM `>=18.2.0 <19.0.0`，Ant Design `>=5.23.4 <6.0.0`。

以 pnpm 为例：

```bash
pnpm add @turingfocus/chat-kit
# 仅 React 入口：
pnpm add react@^18.2.0
# Ant Design 入口再增加：
pnpm add react@^18.2.0 react-dom@^18.2.0 antd@^5.23.4
```

如果宿主已经安装兼容版本的 React、ReactDOM 和 Ant Design，不要重复安装。`@turingfocus/chat-kit` 会安装同版本的六个生产叶子包（含 `chat-auth`）；宿主无需重复声明它们。npm 不能根据导入子路径改变安装依赖，因此 Headless 安装树仍包含这些叶子包，但 `/headless` 的运行时和声明入口不会加载 React、DOM 或 Ant Design。高级消费者如果直接组合多个叶子包，应将所有 `@turingfocus/chat-*` 包锁定到同一个发布版本。

## 3. 准备宿主配置

接入前先从宿主或部署平台准备这些值：

| 配置                     | 是否必填     | 含义                                                                         |
| ------------------------ | ------------ | ---------------------------------------------------------------------------- |
| `baseUrl`                | 是           | TFRobotServer 或宿主 BFF 的聊天 API 前缀；Gateway 会在其后追加 `v1/chat/...` |
| `socketNamespaceUrl`     | 建议显式填写 | Socket.IO Namespace URL；不填时默认使用 `baseUrl` 的 origin 加 `/chat`       |
| `socketPath`             | 否           | Socket.IO path，默认 `/socket.io`                                            |
| `platformId`             | 否           | 查询和创建会话时使用的平台过滤值                                             |
| `serverProfile`          | 否           | 默认 `verified`；仅为当前缺少可靠 join/replay ACK 的 Server 显式选择兼容档位 |
| `SessionProvider`        | 是           | 按需返回当前短期凭据，并处理凭据失效通知                                     |
| `messageCreatorProvider` | 是           | 发送消息时返回当前宿主用户的 `uid`、`name` 和可选头像                        |

例如，若 `baseUrl` 是 `https://host.example.com/robot-proxy/`，Gateway 会请求：

```text
GET https://host.example.com/robot-proxy/v1/chat/conversations
```

`baseUrl` 和 `socketNamespaceUrl` 不得包含 URL 用户名或密码。跨域直连时，服务端必须同时允许宿主页面的 HTTP 请求和 Socket.IO WebSocket 连接。受控第三方应用优先使用宿主 BFF 和短期最小权限 Token，不要向浏览器分发管理密钥。

> 路由提示：某些 TFRobotServer 部署还需要 Namespace、Robot ID 或路由 Header。它们不由公共 Gateway 猜测。请在宿主的 endpoint resolver 或 BFF 中解析这些部署信息，再把最终的 HTTP 前缀、Socket Namespace URL 和 Socket path 传给 Gateway。

## 4. 创建 Gateway 和 ChatClient

下面的工厂把宿主认证、用户身份、端点和诊断回调注入 Chat Kit。`SessionProvider` 每次按需取短期凭据，Chat Kit 不负责登录，也不会替宿主持久化 Token。

```ts
// host-chat-client.ts
import {
  createTFRobotChatClientFactory,
  type ChatClientFactory,
  type SessionInvalidation,
  type SessionProvider,
  type TFRobotSession,
} from "@turingfocus/chat-kit";

export interface HostChatConfig {
  apiBaseUrl: string;
  socketNamespaceUrl: string;
  socketPath?: string;
  platformId?: string;
  getAccessToken(): Promise<string>;
  getCurrentUser(): Promise<{
    uid: string | number;
    name: string;
    avatar?: string | null;
  }>;
  onSessionInvalid(invalidation: SessionInvalidation): void | Promise<void>;
  reportError(error: unknown): void;
}

const REQUEST_TIMEOUT_MS = 10_000;
const deadlineAt = () => Date.now() + REQUEST_TIMEOUT_MS;

export function createHostChatClientFactory(
  config: HostChatConfig,
): ChatClientFactory {
  const sessionProvider: SessionProvider<TFRobotSession> = {
    async getSession() {
      return {
        kind: "bearer",
        token: await config.getAccessToken(),
      };
    },
    onSessionInvalid: config.onSessionInvalid,
  };

  return createTFRobotChatClientFactory({
    baseUrl: config.apiBaseUrl,
    // 默认 verified。只有已确认是当前 legacy Server 时才显式配置：
    // serverProfile: { kind: "current-server" },
    sessionProvider,
    messageCreatorProvider: () => config.getCurrentUser(),
    socketNamespaceUrl: config.socketNamespaceUrl,
    ...(config.socketPath === undefined
      ? {}
      : { socketPath: config.socketPath }),
    ...(config.platformId === undefined
      ? {}
      : { platformId: config.platformId }),
    onDiagnostic: config.reportError,
    onUnhandledError: config.reportError,
    getDisposeOptions: () => ({ deadlineAt: deadlineAt() }),
  });
}

export const getChatDeadlineAt = deadlineAt;
```

要点：

- `getAccessToken()` 应返回当前有效的短期 Token；不要在模块全局变量、URL、日志或浏览器持久化存储中放管理密钥。
- Bearer Token 会进入 HTTP `Authorization: Bearer ...` 和 Socket auth 的 `token` 字段。
- 内部受控宿主如果确实需要 Admin Token，可以返回 `{ kind: "admin", adminKey }`；不要把该模式用于第三方浏览器应用。
- `messageCreatorProvider` 与认证分开，Gateway 不解析 Token 来猜用户身份。
- `deadlineAt` 是 Unix epoch 毫秒的**绝对截止时间**，不是超时秒数；每次操作都要生成新值。
- 默认 `createTFRobotChatClientFactory()` 会从同一组 `baseUrl`、`SessionProvider` 和 `fetch`
  自动创建附件上传器，调用 TFRobotServer 的 `POST /v1/dashboard/remote/source/cos/upload`；宿主
  不需要配置上传 URL、COS 或额外凭据。上传端点不可用或无权限时只影响附件，纯文本仍可发送。
- React/UI 只看到通用 `ChatAttachmentUploader`。非 TFRobot 后端或具有平台上传策略的宿主可向
  `ChatProvider` 传入自己的 uploader；不要在 UI 中读取 Gateway、Token 或固定 COS 路径。

#### 会话切换与连接复用

同一 Gateway 实例、固定服务端与机器人路由、相同认证材料下，健康的 Socket.IO 连接会跨会话复用。
切换仍会订阅目标会话并加载服务端数据；命中缓存时立即展示只读内容，完成同步后才恢复操作。
订阅释放只清理该订阅的监听和异步任务，Gateway 释放才关闭保留的健康连接；宿主须按实例生命周期调用 dispose。
认证材料变化会使旧连接失效，即使新会话的预检失败，也不会继续使用旧身份。路由变化应创建新实例。

当前 TFRobotServer 没有可靠的 leave 操作，连接存活期间可能保留访问过的房间。
Gateway 隔离其他会话的事件；跨会话复用后，缺少会话标识的应用事件（含未知事件和无归属的协议 error）
不会被猜测为当前会话数据。连接级断线和认证错误仍正常呈现。此行为与服务端真正退订不同，
也不承诺补齐未持久化的事件；需要可靠退订的集成应等待相应服务端契约。

#### `current-server` 兼容档位

默认 `verified` 档位对空 join ACK 失败关闭，并要求 Server 在重连时明确证明 replay 完整。若目标部署仍是当前缺少 join ACK 和 durable replay cursor/outbox 的 TFRobotServer，宿主可显式配置：

```ts
serverProfile: {
  kind: "current-server",
  rebase: {
    deadlineMs: 10_000,
    maxItems: 500,
    maxPages: 10,
    pageSize: 50,
  },
},
```

Gateway 用同一次连接或重连取得的短期 session 执行 REST 预检。初次订阅接受空 ACK 前必须成功读取受保护的历史。若状态读取暂时失败，历史仍可打开。此时快照包含 `runStatusUnavailable: true`，即使 `run` 为 `null` 也不能判定会话空闲。Runtime 暂停发送和中断。默认视图提供手动重试，自定义界面可调用 `client.loadConversation()` 重新同步。401、403、404 与显式拒绝继续失败关闭。

状态请求有独立的较短截止时间，最多使用 1 秒或当时剩余请求时间的一半，以较短者为准。历史请求使用原有截止时间。状态请求暂时失败或耗尽这段时间时，成功读取的历史可用于打开和回补会话。

重连空 ACK 后，Gateway 按上限向旧历史分页至 checkpoint，用 identity 与 revision guard 合并持久化消息、事件和 transition。回补成功发布 `degraded`（`complete=false`、`assurance=best-effort`、`source=rest-rebase`）。Gateway 同时通过 `run.replace` 发布已确认状态或 `runStatusUnavailable: true`。后一种情况继续暂停发送和中断，直至实时更新或手动重试确认状态。直接订阅 Gateway 的宿主可以幂等地应用同值的 `run.replace`。

REST 无法补回服务端未持久化的瞬时事件。宿主应将回补记录为 best-effort，并用 lifecycle reason 判断回补是否达到页数或条目上限。

这是宿主控制的迁移档位，不负责修复 Server 的 owner/tenant 授权或 producer 隔离。Server 上线访问校验 join ACK 和经过验证的 durable replay cursor/outbox 后，应移除该配置并回到默认 `verified`。

### 4.1 事件时间和 transition 语义

RobotServer 的一次 Agent Event 可以通过 Socket 多次上报，例如从 `running` 变为 `success` 或 `failed`。这些上报属于同一事件的不同 transition：

- `transition.occurredAt` 表示本次状态变化发生的时间；TFRobot Gateway 将 RobotServer DTO 的 `createTimestamp` 映射到这里。
- `event.createdAt` 只表示稳定的事件创建时间。TFRobot Gateway 仅在 DTO 明确提供 `eventCreateTimestamp` 时才把它放进实时 transition update。
- 如果 RobotServer 没有提供稳定事件创建时间，Gateway 会省略 `event.createdAt`，Runtime 会在首次接收时从 transition 时间推导并固定该值。
- Runtime 按 transition ID 去重并排序，根据最新 transition 推导事件状态；同一事件明确传入冲突的类型、分类、序号或稳定创建时间时仍会报告协议错误。

使用官方 TFRobot Gateway 的宿主无需处理这些字段，也不要把每次 transition 的 `createTimestamp` 当作不可变的事件 `createdAt`。自定义 `ChatGateway` 的实现者必须遵守上述语义：`AgentEventTransitionPayload.createdAt` 可以省略，但一旦提供，就必须在同一事件 ID 的生命周期内保持稳定。

## 5. 在 React 生命周期中挂载

`OwnedChatProvider` 会在挂载后创建一个 `ChatClient`，在 factory 变化或组件卸载时释放它。Factory 的对象引用决定实例是否需要替换，因此要用 `useMemo` 保持稳定。

```tsx
// ChatRoute.tsx
import { ConfigProvider, Spin } from "antd";
import { useMemo } from "react";
import { OwnedChatProvider } from "@turingfocus/chat-kit";

import {
  createHostChatClientFactory,
  type HostChatConfig,
} from "./host-chat-client";
import { HostChatWorkspace } from "./HostChatWorkspace";

export function ChatRoute({ config }: { config: HostChatConfig }) {
  const factory = useMemo(() => createHostChatClientFactory(config), [config]);

  return (
    <ConfigProvider theme={{ token: { colorPrimary: "#2563eb" } }}>
      <OwnedChatProvider
        factory={factory}
        fallback={<Spin />}
        onDisposeError={config.reportError}
      >
        <HostChatWorkspace />
      </OwnedChatProvider>
    </ConfigProvider>
  );
}
```

确保传入的 `config` 本身也是稳定对象。账号、租户、Robot 或环境发生变化时，应创建新的 config/factory，让旧实例先释放，再启用新实例。

如果宿主在 React 树外创建并持有 `ChatClient`，改用：

```tsx
<ChatProvider
  client={hostOwnedClient}
  attachmentUploader={hostOwnedAttachmentUploader}
>
  <HostChatWorkspace />
</ChatProvider>
```

此时 `ChatProvider` **不会**释放外部 client 或 uploader；宿主必须在对应生命周期中执行：

```ts
await hostOwnedClient.dispose({ deadlineAt: Date.now() + 10_000 });
```

## 6. 使用托管会话工作区

推荐的宿主路径是直接挂载 `ChatWorkspace`。它负责查询、刷新、分页、创建、重命名和删除会话，维护 loading/error/selected/pending/mutating 状态，默认选择首个会话，并在创建后自动切换；慢请求不会覆盖用户更新的选择。宿主不再保存会话列表或编写创建和切换流程。

```tsx
import { ChatWorkspace } from "@turingfocus/chat-kit";

export function HostChatWorkspace() {
  return (
    <div style={{ height: "100%", minHeight: 480 }}>
      <ChatWorkspace
        allowCreate
        allowDelete
        allowRename
        getDeadlineAt={() => Date.now() + 10_000}
        pageSize={50}
      />
    </div>
  );
}
```

`ChatWorkspace` 必须位于 `ChatProvider` 或 `OwnedChatProvider` 内。宿主仍负责当前组织和 Robot、最终 HTTP/Socket endpoint、`SessionProvider`、当前用户身份、路由、权限与埋点；Robot、账号或环境变化时，通过替换上层稳定 factory 让旧 Client 和工作区一起释放。

如果 Gateway 不支持对应命令，不传 `allowCreate`、`allowRename` 或 `allowDelete`。三个入口均默认关闭；删除会显示确认对话框。是否允许当前用户修改某个会话、是否需要更强的二次确认、审计与保留策略仍由宿主负责，不能把 UI 开关当成服务端授权。需要定制列表顺序时传入 `orderConversations`；默认严格保留 Gateway 顺序，避免分页后按页重排。

### 6.1 使用无样式托管绑定

宿主需要自己的视觉但不想重复实现会话状态机时，使用 `useConversationWorkspace`。该 hook 返回不可变 `snapshot` 以及 `refresh`、`loadMore`、`createConversation`、`renameConversation`、`deleteConversation` 和 `selectConversation`；它在 effect 中创建 controller，在 Client 更换、StrictMode 回放或卸载时停止旧异步工作，但不会释放宿主持有的 Client。同一会话的重命名与删除互斥；成功删除当前选中会话后工作区清空选择，不会擅自切换到另一条会话。

### 6.2 高级受控组合

只有产品交互确实不同的宿主才需要直接组合 `ChatUiShell` 与 `ChatConversationView`。这两个低层组件保持受控，以下示例展示如何自行管理列表和选择：

```tsx
// HostChatWorkspace.tsx
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChatConversationView,
  ChatUiShell,
  useChatClient,
  type Conversation,
  type ChatContentState,
} from "@turingfocus/chat-kit";

import { getChatDeadlineAt } from "./host-chat-client";

export function HostChatWorkspace() {
  const client = useChatClient();
  const requestRevision = useRef(0);
  const listRevision = useRef(0);
  const [conversations, setConversations] = useState<readonly Conversation[]>(
    [],
  );
  const [selectedId, setSelectedId] = useState<string>();
  const [pendingId, setPendingId] = useState<string>();
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string>();
  const [contentState, setContentState] = useState<ChatContentState>({
    kind: "loading",
  });

  const selectConversation = useCallback(
    async (conversationId: string) => {
      const revision = ++requestRevision.current;
      setPendingId(conversationId);
      setContentState({ kind: "loading" });

      const result = await client.loadConversation({
        conversationId,
        deadlineAt: getChatDeadlineAt(),
      });
      if (revision !== requestRevision.current) return;

      setPendingId(undefined);
      if (!result.ok) {
        setContentState({
          kind: result.error.code === "network" ? "disconnected" : "error",
          description: result.error.message,
        });
        return;
      }

      setSelectedId(conversationId);
      setContentState({ kind: "ready" });
    },
    [client],
  );

  const loadConversationList = useCallback(async () => {
    const revision = ++listRevision.current;
    setListLoading(true);
    setListError(undefined);

    const result = await client.listConversations({
      deadlineAt: getChatDeadlineAt(),
      limit: 50,
    });
    if (revision !== listRevision.current) return;
    setListLoading(false);

    if (!result.ok) {
      setListError(result.error.message);
      setContentState({ kind: "error", description: result.error.message });
      return;
    }

    setConversations(result.value.conversations);
    const first = result.value.conversations[0];
    if (first === undefined) {
      setContentState({ kind: "empty" });
    } else {
      await selectConversation(first.id);
    }
  }, [client, selectConversation]);

  useEffect(() => {
    void loadConversationList();
    return () => {
      requestRevision.current += 1;
      listRevision.current += 1;
    };
  }, [loadConversationList]);

  return (
    <div style={{ height: "100%", minHeight: 480 }}>
      <ChatUiShell
        contentState={contentState}
        conversationListError={
          listError === undefined
            ? undefined
            : { message: listError, onRetry: () => void loadConversationList() }
        }
        conversationListLoading={listLoading}
        conversations={conversations.map((conversation) => ({
          id: conversation.id,
          title: conversation.title,
          description: conversation.description,
          updatedAt: conversation.updatedAt,
        }))}
        onConversationSelect={(id) => void selectConversation(id)}
        pendingConversationId={pendingId}
        selectedConversationId={selectedId}
      >
        <ChatConversationView
          getDeadlineAt={getChatDeadlineAt}
          onCommandError={({ error }) => {
            // 接入宿主遥测；不要记录凭据或包含凭据的原始对象。
            console.error(error.code, error.message);
          }}
        />
      </ChatUiShell>
    </div>
  );
}
```

选择这种高级受控组合时，宿主通常还需要自行补充会话分页、创建会话按钮和业务埋点。`ChatClient` 对命令统一返回 `GatewayResult<T>`：先检查 `result.ok`，失败时读取结构化的 `result.error.code`、`message` 和 `retryable`，不要只依赖 Promise rejection。

### 6.3 记忆事件详情双栏比例

双栏模式的分隔条支持鼠标、触控和键盘调整。Chat Kit 只提供比例状态与回调，不会自行访问宿主存储：

- `defaultEventDetailSplitRatio`：非受控模式的初始左栏比例；
- `eventDetailSplitRatio`：受控模式的左栏比例；
- `onEventDetailSplitRatioChange`：拖动结束或键盘调整后返回新比例。

比例范围是 `0.2`–`0.8`，默认值是 `0.56`。如果整个宿主 App 要共用一个比例，应在 App 级状态或 Store 中只保存一份，并把同一受控值传给所有 `ChatConversationView`。下面以非敏感的布局偏好为例：

```tsx
const SPLIT_RATIO_KEY = "acme.host.chat.event-detail-split-ratio.v1";
const DEFAULT_SPLIT_RATIO = 0.56;

function readSplitRatio(): number {
  try {
    const value = Number(globalThis.localStorage.getItem(SPLIT_RATIO_KEY));
    return Number.isFinite(value) && value >= 0.2 && value <= 0.8
      ? value
      : DEFAULT_SPLIT_RATIO;
  } catch {
    return DEFAULT_SPLIT_RATIO;
  }
}

// 放在当前宿主 App 的共同祖先中，而不是每个会话组件中。
const [eventDetailSplitRatio, setEventDetailSplitRatio] =
  useState(readSplitRatio);

const changeEventDetailSplitRatio = useCallback((ratio: number) => {
  setEventDetailSplitRatio(ratio);
  try {
    globalThis.localStorage.setItem(SPLIT_RATIO_KEY, String(ratio));
  } catch {
    // 存储不可用时保留本次内存状态，不影响继续调整。
  }
}, []);

<ChatConversationView
  eventDetailSplitRatio={eventDetailSplitRatio}
  getDeadlineAt={getChatDeadlineAt}
  onEventDetailSplitRatioChange={changeEventDetailSplitRatio}
/>;
```

不要把 Token、Admin Key 等凭据放进这个布局偏好。若宿主运行在 SSR 环境，应继续把存储访问留在浏览器侧；若不需要跨刷新记忆，直接使用 `defaultEventDetailSplitRatio` 即可。

成品 UI 默认：

- 虚拟化渲染时间轴；
- 用户离开底部后不会强制抢滚动；
- 使用经过清洗的 GFM Markdown，忽略原始 HTML；图片和链接通过统一资源端口访问，私有资源由宿主解析，失败时显示可重试的安全降级；
- 对未知事件或单个自定义渲染器异常执行安全降级；
- 继承外层 Ant Design `ConfigProvider` 的 theme token。

组件自身使用 `height: 100%`，所以宿主必须给父容器一个可计算的高度或最小高度。

### 6.4 Interaction 通道 UI（#170）

Interaction 通道（`ask_colleague`）是 `/remote-tool` 上的通用人机交互协议。

#### ManagerChatApp 默认接入

宿主按原有方式传入 `auth`、`manager` 和 `chat`。聊天就绪后，`ManagerChatApp` 通过传入的
ManagerClient 为当前机器人获取独立的 `action:execute` 会话。服务端完成 Interaction 握手后，
当前会话中的问询在聊天区内联显示。其他会话的问询沿用队列弹窗。权限不足或服务端未完成握手时，
聊天可继续使用。组件会在身份或平台变化、聊天释放及卸载时关闭自己的连接。

省略 `interactionClient` 时，已有的外层 InteractionProvider 优先由组件继承，队列仍由宿主管理。
传入 `interactionClient={null}` 可关闭，或传入自管的 client 替换默认连接。默认连接
有独立的 Socket.IO transport。已有 RemoteTool 的宿主如需共用一个 `/remote-tool` 通道，
可传入下文 bundle 的 `interaction` 和对应的 `interactionIdentity`。

#### 手动创建与所有权

```ts
import { createTFRobotInteractionClient } from "@turingfocus/chat-kit/headless";

const interaction = createTFRobotInteractionClient({
  baseUrl,
  socketPath, // 与 chat / RemoteTool 相同的部署路径
  robotId, // 当前机器人身份
  sessionProvider, // 与 RemoteTool 相同的短期 Session
});
```

legacy adapter 声明默认关闭（`supportsAskUserAdapter=false`），只有宿主显式注册 legacy `ask_user`
时才需要声明支持；具体选项以最终工厂签名为准。

宿主必须在环境、账号、组织或机器人变化时调用 `interaction.dispose()`，再用新身份创建新实例；
不要在多个身份之间复用同一个 client。`InteractionProvider` / 默认工作区都不会释放宿主传入的
client。

需要同时使用普通 RemoteTool 与 Interaction、并共享同一个 `/remote-tool` owner 时，使用
bundle 工厂；`interaction` 字段是 **Interaction 的 options**（至少 `robotId`），不是已创建的
client：

```ts
const bundle = createTFRobotRemoteToolInteractionBundle({
  ...transportOptions,
  tools,
  interaction: { robotId }, // ackTimeoutMs / expectedNamespace 等可选
});
// UI 使用 bundle.interaction；不要再调用 createTFRobotInteractionClient
```

由 bundle 统一释放；同时创建两个独立 client 会争用 `/remote-tool` owner。

#### 接入方式

方式 A（推荐）：把 client 传给默认工作区或完整 Manager UI：

```tsx
<ManagerChatApp
  auth={auth}
  manager={manager}
  chat={chat}
  interactionClient={interaction}
  interactionIdentity={interactionIdentity}
  onChatIdentityChange={handleChatIdentityChange}
/>
// 或
<ChatWorkspace interactionClient={interaction} getDeadlineAt={getDeadlineAt} />
// 或
<ChatCompactWorkspace interactionClient={interaction} getDeadlineAt={getDeadlineAt} />
```

工作区会渲染 `InteractionQueue`：当前会话的活跃问询内联在消息区上方，其他会话的活跃问询使用
全局 Modal，其余待回答项进入浮动角标。默认工作区**只在显式传入非 null `interactionClient`
时**渲染内联卡片与队列；推荐直接把 client 传给工作区或 `ManagerChatApp`。若宿主选择“外层
`InteractionProvider` + 自己的 `InteractionQueue`”组合，工作区的内层 Provider 会继承外层
client 以抑制 legacy/Gateway pending，但工作区不渲染队列；队列、Modal 与 `inlineConversationId`
由宿主统一负责。此时可通过 `conversationViewProps.interactionInline` 显式开启工作区内联，并
仍由宿主的队列协调 `inlineConversationId`，避免同一活跃项重复展示；内联卡与宿主队列使用同一
草稿 store 与 scope，内联/Modal 切换不会丢草稿。为兼容历史行为，
`conversationViewProps.interactionInline` 默认在继承模式下关闭。

`ManagerChatApp` 内置机器人/平台/账号切换。传入非 null `interactionClient` 时**必须**同时传
`interactionIdentity`（创建该 client 时的环境、用户、账号、组织、机器人与平台身份）；否则
`ManagerChatApp` 在渲染时抛出 `TypeError`。确需无身份 client 时必须显式设置
`allowUnscopedInteractionClient`。`robotId` 必填且始终参与比较；其余字段默认也必须精确匹配，
只有显式设置 `allowWildcardInteractionIdentity` 时才把省略字段视为通配。身份不匹配或变为
`undefined`（登出/身份丢失）时 `onChatIdentityChange` 也会触发，宿主应释放旧 client、创建新
client 后更新 props，默认 UI 会先停用旧 client，避免跨环境/用户/机器人串用。直接使用
`ChatWorkspace` 的宿主自行负责同样的切换与释放。

作答草稿默认按 client 实例隔离：替换 client 会丢弃草稿。若宿主在同一身份下重建 client 并希望
保留草稿，给 `InteractionProvider` / 工作区传稳定的 `interactionScope`（可直接使用
`managerChatIdentityScope(identity)`，从 `@turingfocus/chat-kit/manager` 或
`@turingfocus/chat-kit/manager-antd` 导入）；scope 变化时草稿立即失效，同一 scope 内替换
client 则保留。`ManagerChatApp` 会自动以当前身份生成 scope。草稿还会按当前问题的 option
values 过滤，旧问题残留的选项不会提交到新问题。

方式 B：自定义 UI：

```tsx
<InteractionProvider client={interaction}>
  <ChatConversationView interactionInline getDeadlineAt={getDeadlineAt} />
  <InteractionQueue
    labels={labels}
    inlineConversationId={selectedConversationId}
  />
</InteractionProvider>
```

`InteractionQueue` 只负责全局 Modal 与队列角标，不会自行渲染当前会话的内联卡片。
`ChatConversationView` 默认不渲染内联卡；传入 `interactionInline` 时它才内联展示，此时队列必须
收到匹配的 `inlineConversationId`。若不想内联，保持 `interactionInline` 默认关闭并且不要传
`inlineConversationId`，队列会用 Modal 展示活跃项。使用自定义 timeline 时同理：要么用
`useInteractionQueue().active` + `InteractionCard` 自己渲染并传 inline id，要么完全交给 Modal。
默认的 `ChatWorkspace` / `ChatCompactWorkspace` 已实现这套协调逻辑，可直接复用。

如果宿主会隐藏整个会话视图（例如设置面板），使用 `ChatWorkspace` 或
`ChatCompactWorkspace` 时传 `interactionInlineVisible={false}`，队列会自动回退到全局 Modal；
`ManagerChatApp` 已内置该行为。

`InteractionProvider` 的 `client` 为 `undefined` 时整体继承外层 Provider：复用同一订阅、草稿
store、`scope`、`clientGeneration`，不再创建第二套队列/草稿状态，因此内联卡片与宿主的队列 Modal
共享输入草稿；此模式下子 Provider 自己的 `scope` 会被忽略，需要独立 scope 时必须显式传 client。
`client` 为 `null` 时禁用该子树的 Interaction UI。`useInteractionQueue()` 返回 `active` / `waiting` /
`connection` / `now` / `liveCount` / `clientGeneration` / `activate` / `respond` / `getDraft` /
`setDraft`；`active`、`waiting` 与倒计时均来自 Runtime store，不要在 UI 侧重新计算 EDF 或队列
上限。自定义卡片应把 `clientGeneration` 与本问题的 `interactionId` 一起作为 key，防止 client
替换后已挂载的输入区把旧草稿提交给新 client。

#### Legacy 共存

未注入 Interaction client 时，现有 `AskUserRemoteTool` 与 Gateway `pendingInteraction` 路径
保持不变。注入后，legacy 的 pending 项与 Gateway `pendingInteraction` 不再渲染，已完成的结果
历史仍可展示；不要在同一页面同时渲染两套 pending 来源。`supportsAskUserAdapter` 只表示传输层
是否声明 legacy adapter，不是 UI 双轨开关；默认保持 `false`，仅在宿主显式注册 legacy
`ask_user` 时设为 `true`。

#### 状态与文案

- `awaiting-snapshot`：已连接、等待 `interaction_pending` 快照，输入禁用并提示正在同步；
- `disconnected`：输入禁用并提示连接断开；
- `submitting` / `accepted`：等待 ack / 已受理，输入禁用；
- `staleReason=ack_timeout`：提示“回答可能未送达”，保留输入可重试；
- 作答草稿由 Provider 按 `interactionId` 保存；ack 超时重试或内联/Modal 切换不会清空；
- `terminalReason` 由 Runtime 写入；UI 不自行推断终态。

默认文案在 `defaultChatUiLabels`，中文紧凑界面使用 `compactChatZhCN`；宿主可通过 `labels`
覆盖 `interaction*` 可选键。`InteractionQueue` 与 `InteractionCard` 都是公开导出，可单独组合。

#### 验证

仓库内 DOM 测试覆盖 Provider 实例边界、单活动/等待队列投影、legacy 互斥、ack 超时与连接态；
Playwright 使用受控 `/remote-tool` server + 两个独立 browser context 覆盖多 Tab 首答、失主
`closed(answered)`、重连快照、EDF/上限 10、超时/取消与 legacy 不启用。真实 LLM 的
`ask_colleague` 轮次按 #170 单独联调记录，不进入 CI/发布门禁。

## 7. 宿主自定义 UI

不使用 Ant Design UI 时，通过 React hooks 读取状态：

这一接法仍安装同一个门面包，但只从 React 子路径导入：

```tsx
import { useChatClient, useChatSelector } from "@turingfocus/chat-kit/react";

export function CompactComposer() {
  const client = useChatClient();
  const active = useChatSelector((snapshot) =>
    snapshot === null
      ? null
      : {
          conversationId: snapshot.conversation.id,
          canSend: snapshot.capabilities.sendText,
        },
  );

  const send = async (text: string) => {
    if (active === null || !active.canSend) return;
    const result = await client.sendText({
      conversationId: active.conversationId,
      text,
      deadlineAt: Date.now() + 10_000,
    });
    if (!result.ok) {
      // 映射为宿主自己的错误提示。
    }
  };

  return <button onClick={() => void send("你好")}>发送</button>;
}
```

优先使用 `useChatSelector` 订阅实际需要的切片，避免时间轴等无关更新导致整个页面重渲染。只有确实需要完整不可变快照时才使用 `useChatSnapshot()`。

如果需要覆盖某种消息或事件的呈现，可用 `createChatRendererRegistry()` 创建 registry，再传给 `ChatConversationView.renderers`。Registry 支持按 `message:<content-kind>`、`agent-event:<event-type>`、`agent-event:<event-category>` 等粒度覆盖；自定义渲染器仍会被错误边界隔离。

## 8. 非 React 宿主

`ChatClient` 不依赖 React。非 React 页面、桌面壳或其他框架可以直接订阅它：

这一接法只从 Headless 子路径导入，不加载 React 或 Ant Design：

```ts
import {
  createChatClient,
  createTFRobotChatGateway,
} from "@turingfocus/chat-kit/headless";

const gateway = createTFRobotChatGateway(gatewayOptions);
const client = createChatClient({ gateway });

const subscription = client.subscribeState(() => {
  const snapshot = client.getSnapshot();
  renderWithHostFramework(snapshot);
});

const conversations = await client.listConversations({
  deadlineAt: Date.now() + 10_000,
});

// 路由或窗口卸载时：
subscription.dispose();
await client.dispose({ deadlineAt: Date.now() + 10_000 });
```

需要感知“当前活动会话已被删除”的宿主应使用新增的 `subscribeState`；它会在删除成功时收到 `null`，此后 `getSnapshot()` 也返回 `null`，直到另一个会话加载成功。原有 `subscribe(ChatSnapshotListener)` 保持向后兼容，只发布非空快照，不要求既有宿主增加 `null` 分支。Runtime 会先退役该会话的订阅和异步 generation，再发布空状态，因此删除后的迟到实时更新以及 send/interrupt/answer 命令不会继续作用于旧会话。

同一个宿主可以创建多个客户端实例。每个实例都必须拥有独立 Gateway；不要在不同用户、租户或页面之间共享一个可变的全局 Gateway。

## 9. 能力边界

UI 和宿主逻辑应读取当前快照的 `capabilities`，不要假设所有 Gateway 都支持全部命令。

当前 TFRobot Gateway 支持：

- 会话列表、创建、重命名和删除；
- 历史加载与实时订阅；
- 文本发送；
- 对拥有真实活动 `taskId` 的 Run 执行中断。

当前 TFRobot Gateway **不开放实时 Ask User 回答**。UI 可以安全展示交互请求，但回答控件会按能力降级。附件发送、宿主登录系统和平台专属动作也不属于 V1 公共能力。

## 10. 认证与安全边界

宿主负责：

- 登录、登出、Token 刷新和重新认证体验；
- Token 的安全存储策略；
- BFF、CORS、CSP、租户和 Robot 路由；
- 在 `onSessionInvalid` 收到失效通知后刷新会话或引导登录；
- 确保日志、埋点和错误上报不包含 Token、Cookie、Admin Key 或完整原始认证对象。

Chat Kit 负责：

- 仅在请求和连接期间向 `SessionProvider` 获取会话材料；
- 将 HTTP/Socket DTO 校验并映射为标准模型；
- 对事件 transition 去重、排序和合并，维护稳定事件时间并推导最新状态；
- 对真实的不可变事件元数据冲突报告结构化协议错误；
- 将 401、403、超时、网络和协议错误映射为结构化 `ChatError`；
- 在诊断信息中清洗已知凭据值；
- 在客户端释放后停止订阅和晚到事件交付。

不要把 Playground 的开发代理当成生产 BFF。它只用于本仓库本地调试，不会进入生产构建。

## 11. 测试和上线检查

开发阶段可以安装 `@turingfocus/chat-testing`，用 `createMemoryChatGateway()` 在没有真实 RobotServer 的情况下验证宿主页面、生命周期和错误状态。真实服务联调还应覆盖 CORS、Socket path、重连、凭据刷新和路由配置。

合并或上线前至少确认：

- [ ] 所有 Chat Kit 包使用同一版本，peer dependency 无冲突；
- [ ] 宿主父容器有明确高度，窄屏和宽屏布局都可用；
- [ ] 首次加载、空列表、切换会话、网络错误和重试均有可见状态；
- [ ] HTTP 和 Socket 使用同一个当前会话身份，账号切换后旧实例已释放；
- [ ] 发送消息时的 creator 来自当前宿主用户；
- [ ] 每个请求生成新的绝对 `deadlineAt`；
- [ ] 路由卸载、窗口关闭、Feature Flag 回滚和 StrictMode effect replay 不残留 Socket；
- [ ] 日志、URL、浏览器存储和遥测中没有凭据；
- [ ] UI 根据 `capabilities` 禁用不支持的操作；
- [ ] 宿主只消费 `ChatClient` 快照，没有重复订阅或聚合 RobotServer 原始事件；
- [ ] 同一事件从 `running` 更新到 `success`、`failed` 或 `aborted` 时不会产生 metadata conflict；
- [ ] 已用真实目标环境验证 API 前缀、CORS、Socket Namespace/path 和重连；
- [ ] 灰度开关能在旧实现与 Chat Kit 之间安全切换，切换期间不会同时拥有两个活动客户端。

## 12. 仓库内可参考实现

Playground 通过 `ManagerChatApp` 的默认配置直接展示宿主完整界面，真实环境接入示例见
`playground/src/app.tsx` 与 `playground/src/real-environment.ts`。它不在页面中启动模拟后端。

Manager 默认 Robot session scope 为 `chat:read chat:send`。宿主注册 RemoteTool 时应为工具
创建独立 ManagerClient，显式配置 `robotSessionScopes: ["action:execute"]`，再使用该客户端
`connect(robot)` 返回的 SessionProvider。该配置只申请权限，是否授予仍由服务端决定；
不应把工具权限自动并入聊天客户端。两个客户端可共享 AuthClient，并通过同一显式
`createTFRobotSocketConnection` 在相同 Server origin/socketPath 上复用物理连接。

- [Playground 的真实 TFRobotServer 会话装配](../playground/src/robotserver-session.ts)
- [Playground 的 Runtime + React + Ant Design 页面](../playground/src/app.tsx)
- [宿主认证与会话边界 ADR](./adr/006-auth-and-session.md)
- [React + Ant Design 宿主消费者验证](./baselines/tfck-11/host-consumer-validation.md)
- [Office 与 Tauri 接入形态矩阵](./baselines/tfck-12/non-tfrobotfront-consumer-matrix.md)

## 工具展示、资源与文档引用

第三方独立接入的资源/引用端口、默认工具展示和导航见 [扩展接入指南](third-party-parity.md)，
当前能力与限制见 [版本化能力矩阵](baselines/parity-58/capabilities.md)。

## 多会话缓存与可选持久化

默认启用实例隔离的内存缓存，省略 scope 也可使用；持久化、隔离存储、附件重新验证和清理接口见[缓存接入指南](baselines/issue-77/integration.md)。需要保持原加载行为的宿主可设置 `cache: false`。

## Session notices and diagnostics (#82)

`ChatConversationView` and `ChatWorkspace.conversationViewProps` accept `noticeTiming`:
`progressDelayMs` (2000), `disconnectDelayMs` (5000), `recoveredDurationMs` (3000), and
`bestEffortDurationMs` (5000). Values must be finite between 0 and 60000 ms; invalid
values use the default. Hovering or focusing a recovery notice pauses its remaining
time. Notices live inside the panel and never enter conversation history.

`onRequestAuthentication` is an optional host callback; Kit does not implement login.
Send/interrupt/answer rights still come from the live Runtime and capabilities.
A timed-out send with an unknown result asks the user to check history before sending
again. There is no automatic replay.

Create a client with `diagnostics: { appVersion, onRecord }` to supply the host version
and receive safe records. Existing Gateway `onDiagnostic` and `onLifecycleDiagnostic`
callbacks remain independent. `client.getDiagnostics(conversationId)` and
`client.subscribeDiagnostics(listener)` also work without React; React hosts can use
`useChatDiagnostics(conversationId)`. Omitting the ID in the headless API selects all
records in that instance, including global cache failures. A diagnostic subscription
returns a `dispose()` handle.

Records remain in memory after notices close and faults resolve: at most 50 records,
8 KiB per record and 128 KiB total UTF-8 JSON per client. Disposal clears the store.
Repeated occurrences retain first context, first/latest time and count. No credentials,
request headers, message bodies or arbitrary response/details payloads are exported.
Unverified original error text is omitted; a small allowlist of known transport error
messages can be retained. Missing fields are explicitly shown as not provided.
Server Request/Trace IDs are distinct from local operation/error IDs. Browser CORS
header exposure may make response IDs unavailable; Kit does not infer them.

Use `formatChatDiagnostic(record)` from Protocol (or the headless facade) for the same
safe JSON representation as the built-in copy action. New optional UI labels include
`diagnostics`, `copyDiagnostic`, `diagnosticCopied`, `diagnosticCopyFailed`,
`diagnosticDetails`, `noDiagnostics`, `activeFaults`, `signInAgain`,
`recoveredComplete`, `recoveredBestEffort` and `formatChatError`.
The formatter receives the safe standard error, never raw transport data.
