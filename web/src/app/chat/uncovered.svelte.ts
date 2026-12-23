const NAME = "innkeeper-show-elsewhere";

function read(): boolean {
  try {
    return localStorage.getItem(NAME) === "yes";
  } catch {
    return false; // Storage is blocked.
  }
}

let always = $state(read());

/** Whether this person always wants to see what happened without whom they play. It
 * belongs to them and this device, and says nothing about any story. */
export const uncovered = {
  get always(): boolean {
    return always;
  },
  set always(on: boolean) {
    always = on;
    try {
      if (on) localStorage.setItem(NAME, "yes");
      else localStorage.removeItem(NAME);
    } catch {
      // Then it lasts until the page is closed.
    }
  },
};
