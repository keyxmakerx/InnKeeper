import { showTheme, type Theme } from "../../ui/theme";

/** Light or dark belongs to a device, so it stays here and needs no account. */
const NAME = "innkeeper-theme";

export function savedTheme(): Theme {
  try {
    const found = localStorage.getItem(NAME);
    return found === "light" || found === "dark" ? found : "system";
  } catch {
    return "system"; // Storage is blocked.
  }
}

export function chooseTheme(theme: Theme): void {
  showTheme(theme);
  try {
    localStorage.setItem(NAME, theme);
  } catch {
    // Then it lasts until the page is closed.
  }
}
