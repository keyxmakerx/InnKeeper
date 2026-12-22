// Gives the browser test the real AI module. Built only for that test and never
// part of the app.
import * as ai from "../../src/app/ai";

declare global {
  interface Window {
    ai: typeof ai;
  }
}

window.ai = ai;
