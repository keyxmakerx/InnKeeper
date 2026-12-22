import type { Accepts } from "../../protocol/Accepts";
import type { Setting } from "../../protocol/Setting";
import type { Tuning } from "../../protocol/Tuning";
import type { Inherited, SettingRow, SettingValue } from "../../ui/settings";

/** What a slider can reach for a model that does not say how much it reads. */
const MOST_CONTEXT = 262_144;
const MOST_REPLY = 16_000;

type Values = Record<string, SettingValue>;

/** What the engine uses while nothing is set, in tokens. */
export interface Usual {
  context: number;
  reply: number;
}

/** The table of settings as `SettingsForm` draws it, for one model. */
export function rowsFor(
  table: readonly Setting[],
  { settings }: Accepts,
  context: number | null,
): SettingRow[] {
  return table.map(({ key, name, explanation, values }) => {
    const answer = settings.find((one) => one.key === key);
    const note = answer?.used === "yes" ? answer.note : null;
    const row = {
      id: key,
      label: name,
      help: note ? `${explanation} ${note}` : explanation,
      ...(answer?.used === "no" && { unused: answer.note ?? "This model does not use it." }),
    };
    switch (values.type) {
      case "number": {
        const { min, max, step } = values;
        // The steps are not exact in binary.
        const format = (value: number) => String(Number(value.toFixed(2)));
        return { ...row, type: "number", min, max, step, format };
      }
      case "count":
        return { ...row, type: "number", ...reach(key, values.min, values.max, context) };
      case "choice": {
        const options = values.choices.map(({ value, name }) => ({ value, label: name }));
        return { ...row, type: "choice", options: [{ value: "", label: "As usual" }, ...options] };
      }
      case "words":
        return { ...row, type: "words" };
    }
  });
}

function reach(key: Setting["key"], min: number, max: number | null, context: number | null) {
  const format = (value: number) => `${value.toLocaleString("en")} tokens`;
  if (key === "context_tokens") return { min, max: context ?? MOST_CONTEXT, step: 1024, format };
  if (key === "max_tokens") {
    // The engine leaves half for reading.
    const most = Math.min(MOST_REPLY, Math.floor((context ?? MOST_CONTEXT) / 2));
    return { min: 100, max: most, step: 100, format };
  }
  return { min, max: max ?? MOST_REPLY, step: 1 };
}

/** What a service may ignore, once each and not beside every setting. */
export const doubts = ({ settings }: Accepts): string[] => [
  ...new Set(settings.flatMap(({ used, note }) => (used === "maybe" && note ? [note] : []))),
];

/** What applies while nothing is set. For numbers, what changes nothing. */
export function usualFor(table: readonly Setting[], usual: Usual): Record<string, Inherited> {
  const from = "the usual setting";
  const value = ({ key, values }: Setting): SettingValue | undefined => {
    if (key === "context_tokens") return usual.context;
    if (key === "max_tokens") return usual.reply;
    if (values.type === "number") return values.neutral;
    if (values.type === "count") return values.max ?? undefined;
    return values.type === "choice" ? "" : [];
  };
  return Object.fromEntries(
    table.flatMap((setting) => {
      const found = value(setting);
      return found === undefined ? [] : [[setting.key, { value: found, from }]];
    }),
  );
}

export const toValues = (tuning: Tuning | null): Values =>
  Object.fromEntries(Object.entries(tuning ?? {}).filter(([, value]) => value !== null)) as Values;

/** Settings that were made for another model, within what this one can reach. */
export const fitting = (rows: readonly SettingRow[], tuning: Tuning): Tuning => {
  const fit = ([key, value]: [string, SettingValue]): [string, SettingValue] => {
    const row = rows.find(({ id }) => id === key);
    const isNumber = row?.type === "number" && typeof value === "number";
    return [key, isNumber ? Math.min(row.max, Math.max(row.min, value)) : value];
  };
  return Object.fromEntries(Object.entries(toValues(tuning)).map(fit));
};

/** Leaves out what is as usual. `checkSettings` says whether the rest may be saved. */
export const toTuning = (values: Values): Tuning =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value.toString() !== ""));
