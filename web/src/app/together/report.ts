import type { HostMessage, OthersMessage } from "./parts";
import type { Shared } from "./shared";

/** The server takes no more in one report. */
export const MOST_REPORTED = 20;

/** A message by somebody else that is open here and can be handed over. */
export interface Reportable {
  id: string;
  /** Whose words they are, as the story shows them. */
  name: string;
  text: string;
  picture: boolean;
}

/** In the order of the story. One's own are left out: in a report they would stand as if
 * somebody had complained about them. */
export function reportable(shared: Shared): Reportable[] {
  return shared.messages().flatMap(({ id, state, author, content }) => {
    if (state !== "open" || author === shared.player || content === null) return [];
    const { name, text, picture } = content as NonNullable<HostMessage> | OthersMessage;
    return [{ id, name: name || "The narrator", text, picture: !!picture }];
  });
}

/**
 * Hands messages to whoever runs the server, who can read exactly these from then on.
 * They arrive in the order of the story. `report` is the same for all of them, and for
 * another try after one that broke off: the server takes each only once.
 */
export async function reportThese(shared: Shared, report: string, picked: ReadonlySet<string>): Promise<void> {
  for (const { id } of reportable(shared).filter((one) => picked.has(one.id))) {
    await shared.report({ report, ...(await shared.toReport(id)) });
  }
}
