import type { Inherited, SettingRow } from "../../src/ui/settings";

export const rows: SettingRow[] = [
  {
    id: "temperature",
    type: "number",
    label: "Temperature",
    help: "Higher is more surprising, lower is steadier.",
    min: 0,
    max: 2,
    step: 0.05,
    format: (value) => value.toFixed(2),
  },
  {
    id: "top_k",
    type: "number",
    label: "Top K",
    help: "How many words it chooses between.",
    min: 0,
    max: 100,
    step: 1,
    unused: "Not used by this model.",
  },
  {
    id: "effort",
    type: "choice",
    label: "Thinking",
    help: "How long it thinks before it writes.",
    options: [
      { value: "low", label: "A little" },
      { value: "high", label: "A lot" },
    ],
  },
  { id: "stop", type: "words", label: "Stop words", help: "It stops writing when it gets to one." },
];

export const inherited: Record<string, Inherited> = {
  temperature: { value: 0.8, from: "this story" },
  top_k: { value: 40, from: "this story" },
  effort: { value: "low", from: "your settings" },
};
