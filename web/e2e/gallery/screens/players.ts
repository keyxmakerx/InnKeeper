import type { Speaker } from "../../../src/ui/cast";
import type { Player } from "../../../src/ui/Players.svelte";
import { faces } from "./data";

const short = (name: string, { src, accent }: { src?: string; accent?: Speaker["accent"] }) => ({ name, src, accent });
export const personas = {
  mara: { id: "mara", line: "Came in with the storm.", age: 29, ...short("Mara", faces.maren) },
  tam: { id: "tam", line: "Carries bags. Hears everything.", age: 23, ...short("Tam", faces.tam) },
  dario: { id: "dario", line: "Knows every rooftop.", age: 28, ...short("Dario", faces.tamsin) },
  keeper: { id: "imani", line: "Keeps the light at Carrow Point.", age: 44, ...short("Imani", faces.keeper) },
};
/** Three made-up people around one table. */
export const table: Player[] = [
  { id: "robin", name: "Robin", persona: personas.dario, host: true, now: "here" },
  { id: "juno", name: "Juno", persona: personas.tam, now: "writing" },
  { id: "you", name: "Alex", persona: personas.mara, self: true, now: "here" },
];
/** What joining means, for whoever invites and whoever is invited. */
export const admin = "Whoever runs this server sees that this story is shared, who is in it, how big it is and when. They can’t open it. Only messages that a player reports are shown to them.";
/** Both sides see the same one. */
export const code = "HQZRWMKDPXTB";
