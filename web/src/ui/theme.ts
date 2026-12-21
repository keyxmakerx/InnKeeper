import "./theme.css";

/** Follow the device, or stay light or dark. Where the choice is kept is up to the caller. */
export type Theme = "system" | "light" | "dark";

export function showTheme(theme: Theme): void {
  const page = document.documentElement;
  if (theme === "system") delete page.dataset.theme;
  else page.dataset.theme = theme;
}

/** Accent colours a scene can choose from. */
export const tints = ["ember", "moss", "rose", "brass", "tide", "frost"] as const;
export type Tint = (typeof tints)[number];
export const tintClass = (tint: Tint) => `tint-${tint}`;

/** Colours a character can choose from. */
export const voices = [0, 1, 2, 3, 4, 5, 6, 7] as const;
export type Voice = (typeof voices)[number];
export const voiceClass = (voice: Voice) => `voice-${voice}`;
