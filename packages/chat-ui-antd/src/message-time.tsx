import { Tooltip, Typography } from "antd";

/** Compact visual time with the complete host-formatted value available on focus/tap. */
export function EventTime({
  timestamp,
  formatTimestamp,
}: {
  readonly timestamp: number;
  readonly formatTimestamp: (timestamp: number) => string;
}) {
  const full = formatTimestamp(timestamp);
  // Only shorten the built-in ISO-like formats. Arbitrary host labels remain intact.
  const short =
    /^\d{4}-\d{2}-\d{2} (\d{2}:\d{2}:\d{2}) UTC(?:[+-]\d+)?$/u.exec(
      full,
    )?.[1] ?? full;
  const date = new Date(timestamp);
  return (
    <Tooltip title={full} trigger={["hover", "focus", "click"]}>
      <Typography.Text
        type="secondary"
        style={{ fontSize: 12, fontWeight: 400, overflowWrap: "anywhere" }}
      >
        <time
          data-chat-time=""
          data-chat-event-interactive=""
          dateTime={
            Number.isFinite(date.getTime()) ? date.toISOString() : undefined
          }
          title={full}
          aria-label={full}
          tabIndex={0}
        >
          {short}
        </time>
      </Typography.Text>
    </Tooltip>
  );
}
