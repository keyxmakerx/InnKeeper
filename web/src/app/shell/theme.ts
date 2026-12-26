import { type Lines, lines, type Look, looks, showLook, showMovement, showTextSize, showTheme, textSizes, type Theme } from "../../ui/theme";

/** How the app looks belongs to a device, so it stays here and needs no account. */
const THEME = "innkeeper-theme";
const LOOK = "innkeeper-look";
const LINES = "innkeeper-lines";
const SIZE = "innkeeper-text-size";
const STILL = "innkeeper-still";

function read(name: string): string | null {
  try {
    return localStorage.getItem(name);
  } catch {
    return null; // Storage is blocked.
  }
}

function keep(name: string, value: string): void {
  try {
    localStorage.setItem(name, value);
  } catch {
    // Then it lasts until the page is closed.
  }
}

export function savedTheme(): Theme {
  const found = read(THEME);
  return found === "light" || found === "dark" || found === "picture" ? found : "system";
}

export function chooseTheme(theme: Theme): void {
  showTheme(theme);
  keep(THEME, theme);
}

export function savedLook(): Look {
  const found = read(LOOK);
  return looks.find((look) => look === found) ?? looks[0];
}

export function chooseLook(look: Look): void {
  showLook(look, savedLines());
  keep(LOOK, look);
}

/** Undefined until somebody picks. Then it stays when they change the look. */
export function savedLines(): Lines | undefined {
  const found = read(LINES);
  return lines.find((one) => one === found);
}

export function chooseLines(to: Lines): void {
  showLook(savedLook(), to);
  keep(LINES, to);
}

export function savedTextSize(): number {
  const found = Number(read(SIZE) ?? 1);
  return found >= textSizes.least && found <= textSizes.most ? found : 1;
}

export function chooseTextSize(size: number): void {
  showTextSize(size);
  keep(SIZE, String(size));
}

export const savedMovement = (): boolean => read(STILL) !== "yes";

export function chooseMovement(on: boolean): void {
  showMovement(on);
  keep(STILL, on ? "no" : "yes");
}

/** Before anything is drawn. */
export function showSaved(): void {
  showTheme(savedTheme());
  showLook(savedLook(), savedLines());
  showTextSize(savedTextSize());
  showMovement(savedMovement());
}
