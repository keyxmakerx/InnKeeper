import type { CastRecord, HostMessage, OthersMessage } from "./parts";
import type { Shared } from "./shared";

/** The server takes no more in one report. */
export const MOST_REPORTED = 20;

/** A message by somebody else that is open here and can be handed over. */
export interface Reportable {
  id: string;
  /** Whose words they are, as the story shows them. */
  name: string;
  /** Undefined if it could not be read, so that it is not shown anywhere. */
  text: string | undefined;
  picture: boolean;
}

const plain = (name: string): string => name.normalize("NFKC").trim().toLowerCase();

/** In the order of the story. One's own are left out: in a report they would stand as if
 * somebody had complained about them. */
export function reportable(shared: Shared): Reportable[] {
  // Not the name that a player's message says of itself.
  const names = new Map(
    shared.all("cast").flatMap(({ state, content }) => {
      // Null once a character that was shown is gone, and never checked before.
      const { player, cast } = (state === "open" && (content as Partial<CastRecord> | null)) || {};
      if (typeof player !== "string" || player === shared.host || typeof cast?.name !== "string") return [];
      return [[player, cast.name] as const];
    }),
  );
  return shared.messages().flatMap(({ id, state, signed, author, content }): Reportable[] => {
    if (author === shared.player) return [];
    const isHosts = author === shared.host;
    // Nobody knows yet whom somebody plays who has just come in.
    const by = isHosts ? undefined : (names.get(author) ?? "Someone");
    const unreadable = [{ id, name: by ?? "The host", text: undefined, picture: false }];
    if (signed) return unreadable;
    if (state !== "open" || content === null) return [];
    const { name, text, picture } = content as Partial<NonNullable<HostMessage> | OthersMessage>;
    if (typeof name !== "string" || typeof text !== "string") return unreadable;
    // The host can call a character like somebody's persona.
    const isPosing = isHosts && [...names.values()].some((one) => plain(one) === plain(name));
    return [{ id, name: by ?? (isPosing ? `${name}, written by the host` : name || "The narrator"), text, picture: !!picture }];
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
