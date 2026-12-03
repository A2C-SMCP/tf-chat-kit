import { test, expect } from "@playwright/test";

for (const width of [1120, 360, 320]) {
  test(`compact metadata and long text at ${width}px`, async ({ page }) => {
    await page.setViewportSize({
      width: Math.max(width + 48, 400),
      height: 950,
    });
    await page.goto(
      "/iframe.html?id=消息与事件-紧凑布局--default&viewMode=story",
    );
    await page.locator(".showcase-frame").evaluate((el, w) => {
      el.style.maxWidth = `${w}px`;
    }, width);
    const card = page.locator("[data-chat-generated-text]");
    await expect(card).toBeVisible();
    const viewport = card.locator("[data-chat-progress-collapsed]");
    if (width > 400) {
      const content = await viewport.boundingBox();
      const timestamp = await card.locator("[data-chat-time]").boundingBox();
      expect(Math.abs(content!.y - timestamp!.y)).toBeLessThan(6);
      await card.locator("[data-chat-time]").focus();
      await expect(page.getByRole("tooltip")).toContainText(
        "2026-12-03 05:26:38 UTC",
      );
      await page.keyboard.press("Tab");
    } else await expect(card.locator("[data-chat-time]")).toBeHidden();
    await page.locator("[data-chat-event-trigger]").click();
    await expect(page.locator("[data-chat-event-detail]")).toBeVisible();
    await expect(
      page.locator("[data-chat-event-detail] [data-chat-time]"),
    ).toHaveAttribute("aria-label", "2026-12-03 05:26:38 UTC");
    await page.getByRole("button", { name: "切换长内容" }).click();
    await expect(viewport).toHaveAttribute(
      "data-chat-progress-collapsed",
      "true",
    );
    const toggle = card.getByRole("button");
    await toggle.click();
    await expect(viewport).toHaveAttribute(
      "data-chat-progress-collapsed",
      "false",
    );
    await toggle.click();
    await expect(viewport).toHaveAttribute(
      "data-chat-progress-collapsed",
      "true",
    );
    expect(
      await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
  });
}
test("workspace owns one toolbar; standalone view keeps its controls", async ({
  page,
}) => {
  await page.goto(
    "/iframe.html?id=聊天工作区-组合体验--compact&viewMode=story&globals=size:mobile;locale:en-US",
  );
  const toolbar = page.locator("[data-chat-compact-toolbar]");
  await expect(toolbar.getByRole("radio")).toHaveCount(3);
  await expect(page.locator("[data-chat-conversation-toolbar]")).toHaveCount(1);
  await toolbar.getByText("Split", { exact: true }).click();
  await expect(page.locator("[data-chat-event-layout]")).toHaveAttribute(
    "data-chat-event-layout",
    "split",
  );
  const composer = page.locator("[data-chat-composer] textarea");
  const hintId = await composer.getAttribute("aria-describedby");
  const hint = page.locator(`[id="${hintId}"]`);
  await expect(hint).toContainText("Enter");
  expect((await hint.boundingBox())!.height).toBeLessThanOrEqual(1);
  await page.goto(
    "/iframe.html?id=聊天工作区-组合体验--conversation&viewMode=story",
  );
  await expect(
    page.locator("[data-chat-conversation-toolbar]").getByRole("radio"),
  ).toHaveCount(3);
});
test("custom time remains intact and does not open event details when tapped", async ({
  page,
}) => {
  await page.goto(
    "/iframe.html?id=消息与事件-紧凑布局--custom-time&viewMode=story",
  );
  const time = page.locator("[data-chat-generated-text] [data-chat-time]");
  await expect(time).toHaveText(
    "自定义时间 / Thursday afternoon at 13:26:38 (shop timezone)",
  );
  await time.click();
  await expect(page.getByRole("tooltip")).toContainText("shop timezone");
  await expect(page.locator("[data-chat-event-detail]")).toHaveCount(0);
  await page.locator(".showcase-frame").evaluate((el) => {
    el.style.maxWidth = "320px";
  });
  await page.locator('[data-chat-event-trigger="density-message"]').click();
  for (const row of await page.locator("[data-chat-event-row]").all()) {
    expect(
      await row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    const text = row.locator(".ant-typography-ellipsis");
    expect((await text.boundingBox())!.width).toBeGreaterThan(0);
  }
  const heading = page.locator("[data-chat-event-detail] .ant-card-head-title");
  await expect(heading).toContainText("LLM");
  expect((await heading.boundingBox())!.width).toBeGreaterThan(100);
  expect(
    await heading.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
});

test("two compact workspaces keep toolbar state and remounts isolated", async ({
  page,
}) => {
  await page.goto(
    "/iframe.html?id=聊天工作区-组合体验--two-compact-workspaces&viewMode=story&globals=locale:en-US",
  );
  const a = page.getByRole("region", { name: "Workspace A", exact: true });
  const b = page.getByRole("region", { name: "Workspace B", exact: true });
  await expect(a.locator("[data-chat-conversation-toolbar]")).toHaveCount(1);
  await expect(b.locator("[data-chat-conversation-toolbar]")).toHaveCount(1);
  await a
    .locator("[data-chat-compact-toolbar]")
    .getByText("Split", { exact: true })
    .click();
  await expect(a.locator("[data-chat-event-layout]")).toHaveAttribute(
    "data-chat-event-layout",
    "split",
  );
  await expect(b.locator("[data-chat-event-layout]")).toHaveAttribute(
    "data-chat-event-layout",
    "modal",
  );
  await a.getByRole("button", { name: "重置场景 / Reset" }).click();
  await expect(a.locator("[data-chat-conversation-toolbar]")).toHaveCount(1);
  await expect(a.locator("[data-chat-event-layout]")).toHaveAttribute(
    "data-chat-event-layout",
    "modal",
  );
  await expect(b.locator("[data-chat-conversation-toolbar]")).toHaveCount(1);
  await expect(b.locator("[data-chat-event-layout]")).toHaveAttribute(
    "data-chat-event-layout",
    "modal",
  );
});
