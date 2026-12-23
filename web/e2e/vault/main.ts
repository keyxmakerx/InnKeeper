// Gives the browser test the real vault module. Built only for that test and
// never part of the app.
import * as vault from "../../src/app/vault";
import { onlyOurWorkers, startWorker } from "../../src/app/workers";
import { Meaning } from "../../src/app/memory/meaning/meaning";

const harness = { ...vault, onlyOurWorkers, startWorker, Meaning };
export type Harness = typeof harness;

declare global {
  interface Window {
    vault: Harness;
  }
}

// The test looks for this mark in the built app, where it must not be.
document.documentElement.dataset.page = "vault-test-page";
window.vault = harness;
