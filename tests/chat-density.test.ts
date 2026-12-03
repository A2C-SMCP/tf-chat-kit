import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ChatTimelineItem,
  createChatRendererRegistry,
} from "../packages/chat-ui-antd/src/index.js";
import type { Message } from "../packages/chat-protocol/src/index.js";

const message: Message = {
  kind: "message",
  id: "m",
  conversationId: "c",
  role: "assistant",
  createdAt: Date.UTC(2026, 11, 3, 5, 26, 38),
  content: { kind: "text", text: "正文" },
};
function render(
  item: Message,
  formatTimestamp?: (timestamp: number) => string,
) {
  return renderToStaticMarkup(
    createElement(ChatTimelineItem, {
      item,
      registry: createChatRendererRegistry(),
      formatTimestamp,
    }),
  );
}
describe("compact message metadata", () => {
  it("retains the full accessible datetime while using a short visual default", () => {
    const html = render(message);
    expect(html).toContain('dateTime="2026-12-03T05:26:38.000Z"');
    expect(html).toContain('aria-label="2026-12-03 05:26:38 UTC"');
    expect(html).toContain(">05:26:38</time>");
    expect(html).not.toContain("assistant ·");
    expect(html).toContain('role="group" aria-label="assistant"');
    expect(render({ ...message, role: "user" })).toContain(
      'role="group" aria-label="user"',
    );
  });
  it("preserves custom authors and non-conversational roles", () => {
    expect(
      render({ ...message, author: { id: "author", displayName: "顾问 A" } }),
    ).toContain("顾问 A");
    expect(render({ ...message, role: "system" })).toContain(">system</span>");
  });
  it("does not parse or discard a host-formatted timestamp", () => {
    const full = "Thursday 13:26:38 / custom timezone";
    expect(render(message, () => full)).toContain(`>${full}</time>`);
  });
  it("renders invalid timestamps without throwing or invalid datetime attributes", () => {
    const html = render({ ...message, createdAt: 1e20 });
    expect(html).toContain("Unknown time");
    expect(html).not.toContain("dateTime=");
  });
});
