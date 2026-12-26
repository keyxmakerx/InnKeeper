import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import type { LedgerChange } from "../../protocol/LedgerChange";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { initSync } from "../../wasm/inn_wasm";
import type { Story } from "../chat/story.svelte";
import { SeenLedger } from "./seen.svelte";

const [UNA, MARTA] = [crypto.randomUUID(), crypto.randomUUID()];

beforeAll(() => {
  initSync({ module: readFileSync(resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm")) });
});

test("what stands beside a name is what everybody could see, and never a secret", () => {
  const change = (line: LedgerChange["line"], now: string, secret = false): LedgerChange => ({ whose: MARTA, line, now, secret, by_hand: false });
  const said = (known: string[], changes: LedgerChange[]) => ({
    id: crypto.randomUUID(),
    revision: 0,
    from: { character: MARTA },
    text: "Marta looks up.",
    hidden: false,
    out_of_character: null,
    present: { known },
    stamp: null,
    ledger: { read: 0, changes },
  });
  const branch = [
    said([UNA, MARTA], [
      change("doing", "stirring the stew"),
      change({ piece: "Linen apron" }, "worn"),
      change({ piece: "Boots" }, "off"),
      change({ piece: "Silver key" }, "worn", true),
      change("feeling", "worried", true),
    ]),
    said([MARTA], [change("doing", "counting the coins")]),
  ];
  const saved = { playing: UNA, cast: [{ piece: MARTA }], ledger: { runs: "on_request", starts: [], kept: [], seen: null } };
  const glance = (lines: number, who: string) => {
    const story = { saved: saved as unknown as SavedRoleplay, branch: branch.slice(0, lines) as unknown as SavedMessage[], stage: [MARTA] };
    let found!: ReturnType<SeenLedger["glance"]>;
    $effect.root(() => {
      const ledger = new SeenLedger(story as unknown as Story);
      found = ledger.glance(who);
      ledger.close();
    })();
    return found;
  };
  expect(glance(1, MARTA)).toEqual({ doing: "stirring the stew", wears: "Boots (off), linen apron" });
  // Una was not there for what came next, so she does not know what Marta does now.
  expect(glance(2, MARTA)).toEqual({ wears: "Boots (off), linen apron" });
  expect(glance(2, crypto.randomUUID())).toEqual({});
});
