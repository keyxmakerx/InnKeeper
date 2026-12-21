type Row = {
  id: string;
  label: string;
  /** One plain sentence on what it does. */
  help: string;
  /** Why the chosen model ignores it, such as "Not used by this model". */
  unused?: string;
};

/** One setting, described well enough to draw it. A new setting is a new row. */
export type SettingRow = Row &
  (
    | {
        type: "number";
        min: number;
        max: number;
        step: number;
        format?: (value: number) => string;
      }
    | { type: "choice"; options: readonly { value: string; label: string }[] }
    | { type: "words" }
  );

export type SettingValue = number | string | string[];

/** What applies when this screen sets nothing, and where that comes from. */
export type Inherited = { value: SettingValue; from: string };
