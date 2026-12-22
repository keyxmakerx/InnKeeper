<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import TextField from "../../ui/TextField.svelte";
  import * as api from "../api";
  import CodeField from "../CodeField.svelte";
  import Command from "../Command.svelte";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import { ADMIN_CODE, NO_MATCH } from "../words";
  import Doorway from "./Doorway.svelte";

  let { ended }: { ended: boolean } = $props();
  let email = $state("");
  let password = $state("");
  let totp = $state("");
  const sending = new Sending({ unauthorized: NO_MATCH, bad_request: NO_MATCH });

  async function signIn() {
    try {
      desk.enter(await api.signIn({ email, password, totp }));
    } finally {
      totp = "";
    }
  }
</script>

<Doorway title="Admin sign-in">
  {#if ended && !sending.problem}
    <Notice>You were signed out, because nothing happened here for a while.</Notice>
  {/if}
  <form onsubmit={(event) => sending.run(event, signIn)}>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    <TextField label="Email" type="email" autocomplete="username" required bind:value={email} />
    <TextField
      label="Password"
      type="password"
      autocomplete="current-password"
      required
      bind:value={password}
    />
    <CodeField bind:value={totp} />
    <div>
      <Button look="main" type="submit" busy={sending.busy}>
        {sending.busy ? "Signing in…" : "Sign in"}
      </Button>
    </div>
  </form>
  <details>
    <summary>Lost your password or your phone?</summary>
    <p>
      Run this on the machine that InnKeeper runs on. It prints a link that makes a new admin
      account, and with that you can remove the old one.
    </p>
    <Command text={ADMIN_CODE} />
  </details>
</Doorway>

<style>
  summary {
    cursor: pointer;
    color: var(--mut);
  }
  details p {
    margin: 10px 0;
  }
</style>
