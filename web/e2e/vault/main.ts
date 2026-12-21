// Gives the browser test the real vault module. Built only for that test and
// never part of the app.
import * as vault from "../../src/app/vault";
import { onlyPasswordWorker } from "../../src/app/vault/passwordHash";

const harness = { ...vault, onlyPasswordWorker };
export type Harness = typeof harness;

declare global {
  interface Window {
    vault: Harness;
  }
}

window.vault = harness;
