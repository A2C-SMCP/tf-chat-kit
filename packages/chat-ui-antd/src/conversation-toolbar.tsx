import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Internal slot owned by a workspace instance; standalone views render in place. */
export const ConversationToolbarContext = createContext<HTMLElement | null>(
  null,
);
export function ConversationToolbar({
  children,
}: {
  readonly children: ReactNode;
}) {
  const target = useContext(ConversationToolbarContext);
  const content = (
    <div
      data-chat-conversation-toolbar=""
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-end",
        gap: 8,
        flexWrap: "wrap",
        minWidth: 0,
        padding: target ? 0 : "4px 12px",
      }}
    >
      {children}
    </div>
  );
  return target ? createPortal(content, target) : content;
}
