import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Button, Space } from "antd";
import {
  ChatTimeline,
  ChatEventDetail,
  type ChatEventItem,
} from "@turingfocus/chat-ui-antd";
import type { GenericAgentEvent } from "@turingfocus/chat-protocol";
import {
  conversationId,
  toolEvent,
  unknownEvent,
} from "../support/fixtures/chat.js";
import { Scene } from "../support/decorators/scene.js";
import { useShowcase } from "../support/decorators/settings.js";

function Density({ customTime }: { customTime: boolean }) {
  const { labels } = useShowcase();
  const [long, setLong] = useState(false);
  const [selected, setSelected] = useState<ChatEventItem>();
  const item: GenericAgentEvent = {
    kind: "agent-event",
    eventCategory: "generic",
    eventType: "LLM",
    id: "density-message",
    conversationId,
    status: "success",
    createdAt: Date.UTC(2026, 11, 3, 5, 26, 38),
    transitions: [
      {
        id: "density-transition",
        status: "success",
        occurredAt: Date.UTC(2026, 11, 3, 5, 26, 38),
        generatedTexts: [
          long
            ? Array.from(
                { length: 30 },
                (_, i) => `第 ${i + 1} 项：核对流量、商品表现和经营建议。`,
              ).join("\n\n")
            : "接下来查看货品结构、市场大盘和核心单品流量结构。",
        ],
      },
    ],
  };
  const formatTimestamp = customTime
    ? () => "自定义时间 / Thursday afternoon at 13:26:38 (shop timezone)"
    : undefined;
  return (
    <Scene
      title="紧凑消息与完整时间"
      description="切换窄屏，查看完整时间和详情；追加内容验证长消息折叠。"
    >
      <Space>
        <Button onClick={() => setLong((v) => !v)}>切换长内容</Button>
      </Space>
      <div style={{ height: 340 }}>
        <ChatTimeline
          conversationId={conversationId}
          items={customTime ? [item, toolEvent, unknownEvent] : [item]}
          labels={labels}
          formatTimestamp={formatTimestamp}
          onEventSelect={setSelected}
        />
      </div>
      {selected && (
        <ChatEventDetail
          item={selected}
          labels={labels}
          formatTimestamp={formatTimestamp}
        />
      )}
    </Scene>
  );
}
const meta = {
  title: "消息与事件/紧凑布局",
  component: Density,
  args: { customTime: false },
} satisfies Meta<typeof Density>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = { name: "时间、详情与长消息" };
export const CustomTime: Story = {
  name: "宿主自定义时间",
  args: { customTime: true },
};
