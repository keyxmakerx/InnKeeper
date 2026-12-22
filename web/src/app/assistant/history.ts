import { estimateTokens } from "../../engine";
import type { ChatMessage } from "../../protocol/ChatMessage";

/** For the marks around a message that every service adds. */
const AROUND = 8;

export const sizeOf = (messages: readonly ChatMessage[]): number =>
  messages.reduce(
    (sum, { content, tool_calls = [] }) =>
      sum +
      AROUND +
      estimateTokens(content) +
      tool_calls.reduce((all, call) => all + estimateTokens(call.name + call.arguments), 0),
    0,
  );

/** For a model without tools: only what was said. */
export const spoken = (messages: readonly ChatMessage[]): ChatMessage[] =>
  messages.flatMap(({ role, content }) => (role !== "tool" && content ? [{ role, content }] : []));

const LEFT_OUT = JSON.stringify({ note: "Left out to make room. Read it again if you need it." });

/**
 * The newest part of a conversation that fits. It begins with something the
 * person wrote, and a tool call never loses its answer.
 */
export function shorten(messages: readonly ChatMessage[], room: number): ChatMessage[] {
  let kept = [...messages];
  while (sizeOf(kept) > room) {
    const next = kept.findIndex(({ role }, at) => at > 0 && role === "user");
    if (next < 0) break;
    kept = kept.slice(next);
  }
  // One question alone can lead to more than fits.
  for (let at = 0; at < kept.length && sizeOf(kept) > room; at++) {
    const message = kept[at]!;
    if (message.role === "tool" && message.content.length > LEFT_OUT.length) {
      kept[at] = { ...message, content: LEFT_OUT };
    }
  }
  return kept;
}
