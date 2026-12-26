import "./theme.css";

/** Follow the device or the picture of the story, or stay light or dark. Where the choice
 * is kept is up to the caller. */
export type Theme = "system" | "picture" | "light" | "dark";

let theme: Theme = "system";
let isBright: boolean | undefined;

function light(): void {
  const page = document.documentElement;
  if (theme === "light" || theme === "dark") page.dataset.theme = theme;
  else if (theme === "picture" && isBright !== undefined) page.dataset.theme = isBright ? "light" : "dark";
  else delete page.dataset.theme;
}

export function showTheme(to: Theme): void {
  theme = to;
  light();
}

/** Whether the picture is a bright one. Undefined while there is none. */
export function showBright(bright: boolean | undefined): void {
  isBright = bright;
  light();
}

/** How it all looks. Each is one file in `looks/`, and every screen stands the same in all of them. */
export const looks = ["velvet", "block", "ink"] as const;
export type Look = (typeof looks)[number];
export const lookNames: Record<Look, { label: string; about: string }> = {
  velvet: { label: "Velvet", about: "Calm, with soft edges. The picture melts into the page." },
  block: { label: "Block", about: "Square and modern, with solid cards and large covers." },
  ink: { label: "Ink", about: "Torn paper and brush strokes, like a page printed by hand." },
};

/** How the lines of a story stand on the page. Every look has all three. */
export const lines = ["text", "cards", "bubbles"] as const;
export type Lines = (typeof lines)[number];
/** Until somebody picks. */
const linesOf: Record<Look, Lines> = { velvet: "text", block: "cards", ink: "text" };

/** Without `lines`, those that go with the look. */
export function showLook(look: Look, lines: Lines = linesOf[look]): void {
  const page = document.documentElement;
  page.dataset.lines = lines;
  // The first one needs no name, so pages where nobody has chosen are in it.
  if (look === looks[0]) delete page.dataset.look;
  else page.dataset.look = look;
}

/** How large the words of a story are, beside what the look gives them. */
export const textSizes = { least: 0.85, most: 1.5, step: 0.05 };
export function showTextSize(size: number): void {
  document.documentElement.style.setProperty("--told-scale", String(size));
}

/** Off for whoever wants everything to stand still, whatever the device says. */
export function showMovement(on: boolean): void {
  document.documentElement.toggleAttribute("data-still", !on);
}

/** The colours people choose from, for a character or a kind of lore. */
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
