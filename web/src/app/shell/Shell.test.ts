import { flushSync, mount, unmount } from "svelte";
import { expect, test } from "vitest";
import { toast, toasts } from "../../ui/toasts.svelte.ts";
import type { OpenVault } from "../vault";
import Shell from "./Shell.svelte";

const open = () => {
  const account = {
    user: "u",
    email: "sam@inn.example",
    agreed: true,
    emailConfirmed: true,
    emailReset: true,
    sendsEmail: true,
    notices: [],
    vault: "v",
    password: true,
    authenticator: false,
    sessionKey: null,
  };
  const shell = mount(Shell, { target: document.body, props: { account, vault: {} as OpenVault } });
  flushSync();
  return shell;
};

test("a toast does not come back after locking", async () => {
  const shell = open();
  toast("Wren Aldous is removed", () => {});
  flushSync();
  expect(document.body.textContent).toContain("Wren Aldous is removed");
  await unmount(shell);
  expect(toasts.now).toBeUndefined();

  // From work that ended only after the vault had locked.
  toast("Osric is removed", () => {});
  const next = open();
  expect(document.body.textContent).not.toContain("Osric");
  await unmount(next);
});
