import { type Look, looks, showLook, showMovement, showTheme, type Theme } from "../../ui/theme";

/** How the app looks belongs to a device, so it stays here and needs no account. */
const THEME = "innkeeper-theme";
const LOOK = "innkeeper-look";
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
  showLook(look);
  keep(LOOK, look);
}

export const savedMovement = (): boolean => read(STILL) !== "yes";

export function chooseMovement(on: boolean): void {
  showMovement(on);
  keep(STILL, on ? "no" : "yes");
}

/** Before anything is drawn. */
export function showSaved(): void {
  showTheme(savedTheme());
  showLook(savedLook());
  showMovement(savedMovement());
}
