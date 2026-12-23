import type { AdminAccount } from "../protocol/AdminAccount";
import * as api from "./api";

type Place =
  | { at: "opening" }
  | { at: "unreachable" }
  /** A new server, which has no admin yet. */
  | { at: "setup"; only: string | null }
  | { at: "door"; ended: boolean }
  | { at: "desk"; account: AdminAccount };

/** A little less than on the server. */
const PROOF_LASTS = 8 * 60_000;

/** Who is signed in, and the question for proof before a risky change. */
class Desk {
  place = $state.raw<Place>({ at: "opening" });
  /** Set while the page asks for the password and a code. */
  asking = $state.raw<{ answer: (confirmed: boolean) => void }>();
  #proved = 0;

  async open(): Promise<void> {
    this.place = { at: "opening" };
    try {
      const setup = await api.setup();
      if (!setup.done) {
        this.place = { at: "setup", only: setup.at };
        return;
      }
      this.enter(await api.account());
    } catch (error) {
      const out = error instanceof api.ApiFailure && error.code === "unauthorized";
      this.place = out ? { at: "door", ended: false } : { at: "unreachable" };
    }
  }

  enter(account: AdminAccount): void {
    this.place = { at: "desk", account };
  }

  async leave(): Promise<void> {
    await api.signOut();
    this.#proved = 0;
    this.place = { at: "door", ended: false };
  }

  /** Runs a call to the server for someone who is signed in. Goes back to the
      door if the session has ended. Asks for proof if the change needs it, and
      gives undefined if the person thinks better of it. */
  async call<Answer>(work: () => Promise<Answer>): Promise<Answer | undefined> {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof api.ApiFailure)) throw error;
      if (error.code === "unauthorized") this.#ended();
      // The terms have changed since the page opened, or this admin never saw them.
      if (error.code === "terms_needed" && this.#hasAgreed()) {
        await this.open();
        return undefined;
      }
      if (error.code !== "confirm_needed") throw error;
    }
    if (!(await this.#confirmed())) return undefined;
    return this.call(work);
  }

  #hasAgreed(): boolean {
    return this.place.at === "desk" && this.place.account.agreed;
  }

  /** The session ran out, which only says so once someone does something. */
  #ended(): void {
    this.asking = undefined;
    this.#proved = 0;
    this.place = { at: "door", ended: true };
  }

  /** For what the browser does by itself, such as a download, where the server
      cannot ask first. False if the person thinks better of it. */
  async prove(): Promise<boolean> {
    return Date.now() - this.#proved < PROOF_LASTS || this.#confirmed();
  }

  #confirmed(): Promise<boolean> {
    return new Promise((answer) => {
      this.asking = {
        answer: (confirmed) => {
          this.asking = undefined;
          if (confirmed) this.#proved = Date.now();
          answer(confirmed);
        },
      };
    });
  }
}

export const desk = new Desk();
