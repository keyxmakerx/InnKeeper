// Gives the browser test the real record store, vault and sign-in. Built only
// for that test and never part of the app.
import { here, join, lock, prepare, signIn, start } from "../../src/app/account/account.svelte";
import { Data } from "../../src/app/data";

const harness = {
  lock,
  signIn,
  start,
  async signUp(invite: string, email: string, password: string): Promise<void> {
    await join(invite, email, await prepare(email, { password: password }), true);
  },
  /** Opens the records of whoever is signed in and unlocked. */
  async open(): Promise<Data> {
    const { place } = here;
    if (place.at !== "open") throw new Error(`Not open but ${place.at}`);
    return Data.open({ user: place.account.user, vault: place.vault });
  },
};
export type Harness = typeof harness;

declare global {
  interface Window {
    inn: Harness;
    data: Data;
  }
}

window.inn = harness;
