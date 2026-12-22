import {
  oldPasswordUnlocker,
  recoveryUnlocker,
  type Unlocker,
  type WrappedCopy,
} from "../../vault";

/** A password or recovery code from another time, for copies that only it opens. */
export class Old {
  by = $state<"code" | "password">("code");
  text = $state("");
  copies = $state.raw<readonly WrappedCopy[]>([]);

  readonly passwords = $derived(this.copies.filter(({ kind }) => kind === "password"));

  /** One for each copy that it could open. Drop them afterwards. */
  async unlockers(): Promise<Unlocker[]> {
    if (this.by === "code") return [await recoveryUnlocker(this.text)];
    return Promise.all(this.passwords.map(({ blob }) => oldPasswordUnlocker(this.text, blob)));
  }
}
