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

/** Letters of an old answer that stay once room runs out. */
const SHORT = 400;

/** An exchange without what happened between the question and the answer. */
function gist(exchange: readonly ChatMessage[]): ChatMessage[] {
  const said = spoken(exchange);
  const answers = said.filter(({ role }) => role !== "user").map(({ content }) => content);
  const all = answers.join("\n\n");
  const short = [...all].length > SHORT ? `${[...all].slice(0, SHORT).join("")}…` : all;
  return [...said.filter(({ role }) => role === "user"), { role: "assistant", content: short || "Done." }];
}

/**
 * A conversation that fits. What was looked up goes first, then long answers, and only
 * then what the person said, the oldest first each time. A tool call never loses its answer.
 */
export function shorten(messages: readonly ChatMessage[], room: number): ChatMessage[] {
  const exchanges: ChatMessage[][] = [];
  for (const message of messages) {
    if (message.role === "user" || !exchanges.length) exchanges.push([message]);
    else exchanges.at(-1)!.push(message);
  }
  let size = sizeOf(messages);
  const put = (at: number, next: ChatMessage[]) => {
    size += sizeOf(next) - sizeOf(exchanges[at]!);
    exchanges[at] = next;
  };
  const emptied = (message: ChatMessage): ChatMessage =>
    message.role === "tool" && message.content.length > LEFT_OUT.length ? { ...message, content: LEFT_OUT } : message;
  const newest = exchanges.length - 1;
  for (let at = 0; at < newest && size > room; at++) put(at, exchanges[at]!.map(emptied));
  for (let at = 0; at < newest && size > room; at++) put(at, gist(exchanges[at]!));
  while (exchanges.length > 1 && size > room) size -= sizeOf(exchanges.shift()!);
  // One question alone can lead to more than fits.
  const kept = exchanges.flat();
  for (let at = 0; at < kept.length && size > room; at++) {
    const next = emptied(kept[at]!);
    size += sizeOf([next]) - sizeOf([kept[at]!]);
    kept[at] = next;
  }
  return kept;
}
