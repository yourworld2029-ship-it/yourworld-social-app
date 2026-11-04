import { type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Keep the fixed conversation outside the inbox's scrolling/composited layer. */
export function ChatViewport({ children }: { children: ReactNode }) {
  return typeof document === "undefined" ? null : createPortal(children, document.body);
}
