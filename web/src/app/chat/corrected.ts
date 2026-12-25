import { forLedger, RoleplayLedger } from "../../engine/ledger";
import type { LedgerChange } from "../../protocol/LedgerChange";
import type { MessageStamp } from "../../protocol/MessageStamp";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { keyOf } from "./ledger.svelte";
import type { Moment } from "./scene";

/** What the user put right by hand while a reply was the newest one. It is kept in that
 * reply, but it is true of the story, so it holds in another version of it too. */
export interface Corrected {
  /** The moment before the reply, with what was put right. For a request, never to be saved. */
  moment: Moment;
  /** What the new version holds of it from the start. */
  ledger: SavedMessage["ledger"];
  stamp: MessageStamp | null;
}

/** `isThere`: whether somebody is at the new version. They may have come only with the one
 * before, and then those who are there have not seen what is true of them. */
export function corrected(moment: Moment, before: SavedMessage, isThere: (who: string) => boolean): Corrected {
  const stamp = before.stamp?.by_hand ? before.stamp : null;
  const { whole, changes } = withNotes(moment, before.ledger.changes, isThere);
  const ledger = { read: null, changes };
  if (!stamp && changes.length === 0) return { moment, ledger, stamp };
  // A group goes by the newest message that it has heard.
  const last = moment.branch.findLast((one) => !one.hidden && !one.out_of_character)?.id;
  const stamped = (one: SavedMessage) => (stamp && one.id === last ? { ...one, stamp } : one);
  return { moment: { ...moment, branch: moment.branch.map(stamped), whole: whole.map(stamped) }, ledger, stamp };
}

function withNotes(moment: Moment, noted: readonly LedgerChange[], isThere: (who: string) => boolean) {
  const { roleplay, whole } = moment;
  const byHand = noted.filter((one) => one.by_hand);
  if (byHand.length === 0) return { whole, changes: [] };
  const core = new RoleplayLedger(roleplay.ledger);
  try {
    core.setChat(0, whole.map(forLedger));
    const changes = byHand.filter((change) => {
      const key = keyOf(change.line);
      const isSame = (one: { line: LedgerChange["line"] }) => keyOf(one.line) === key;
      // What was only made secret says what the reply said, and that is gone.
      const now = JSON.stringify(change.now);
      const isFromReply = noted.some(
        (one) => !one.by_hand && one.whose === change.whose && isSame(one) && JSON.stringify(one.now) === now,
      );
      // What was only ended has never begun without the reply.
      const isNothing = change.now === null && !core.page(change.whose, "narrator").lines.some(isSame);
      return !isFromReply && !isNothing;
    }).map((change) => (isThere(change.whose) ? change : { ...change, secret: true }));
    const notes = new Map<string, SavedMessage["ledger"]>();
    for (const { whose, line, now, secret } of changes) {
      try {
        for (const one of core.write(whose, line, now, secret || undefined)) notes.set(one.message, one.notes);
      } catch {
        // There is no room for it on the page before the reply. The new version still has it.
      }
    }
    const told = whole.map((one) => {
      const ledger = notes.get(one.id);
      return ledger ? { ...one, ledger } : one;
    });
    return { whole: told, changes };
  } finally {
    core.close();
  }
}
