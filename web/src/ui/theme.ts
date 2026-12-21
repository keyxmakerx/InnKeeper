import "./theme.css";

/** Follow the device, or stay light or dark. Where the choice is kept is up to the caller. */
export type Theme = "system" | "light" | "dark";

export function showTheme(theme: Theme): void {
  const page = document.documentElement;
  if (theme === "system") delete page.dataset.theme;
  else page.dataset.theme = theme;
}

/** The colours people choose from, for a scene, a character or a kind of lore. */
export const accents = [
  "gray",
  "red",
  "orange",
  "gold",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
] as const;
export type Accent = (typeof accents)[number];

/** Buttons and links inside follow this colour, as `--acc`. */
export const tintClass = (accent: Accent) => `tint-${accent}`;
/** For anything about one character or piece, as `--voice`. */
export const voiceClass = (accent: Accent) => `voice-${accent}`;

/** What people see when they pick one. */
export const accentNames: Record<Accent, string> = {
  gray: "Ash",
  red: "Garnet",
  orange: "Ember",
  gold: "Brass",
  green: "Moss",
  teal: "Tide",
  blue: "Frost",
  purple: "Dusk",
  pink: "Rose",
};
