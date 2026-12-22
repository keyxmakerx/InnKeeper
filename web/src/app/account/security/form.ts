import type { Account } from "../api";
import type { Names } from "./names.svelte";

/** What every form on the security page gets. */
export interface FormProps {
  account: Account;
  /** Whether they have a passkey that this browser can use. */
  passkey: boolean;
  names: Names;
  onclose: () => void;
}
