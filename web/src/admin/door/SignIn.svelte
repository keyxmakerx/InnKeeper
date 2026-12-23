<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import TextField from "../../ui/TextField.svelte";
  import * as api from "../api";
  import CodeField from "../CodeField.svelte";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import { passkeysWork } from "../passkey";
  import { NO_MATCH, WRONG_PASSKEY } from "../words";
  import NewLink from "../NewLink.svelte";
  import Doorway from "./Doorway.svelte";

  let { ended }: { ended: boolean } = $props();
  let email = $state("");
  let password = $state("");
  let totp = $state("");
  const sending = new Sending({ unauthorized: NO_MATCH, bad_request: NO_MATCH });

  const byPasskey = new Sending({ unauthorized: WRONG_PASSKEY, not_found: WRONG_PASSKEY });

  const usePasskey = async () => desk.enter(await api.signInWithPasskey());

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
    <TextField label="Email" type="email" name="email" autocomplete="username" required bind:value={email} />
    <TextField
      label="Password"
      type="password"
      name="password"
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
  {#if passkeysWork}
    <section aria-label="Passkey">
      {#if byPasskey.problem}<Notice look="problem">{byPasskey.problem}</Notice>{/if}
      <div>
        <Button
          icon="key"
          busy={byPasskey.busy}
          onclick={() => byPasskey.run(undefined, usePasskey)}
        >
          Sign in with a passkey
        </Button>
      </div>
    </section>
  {/if}
  <p class="quiet">
    This is not the account you play with. If your password manager offers both, pick the admin's.
  </p>
  <details>
    <summary>Lost your password or your phone?</summary>
    <p>
      Whoever runs this server can get a link that makes a new admin account. With that you can
      remove the old one.
    </p>
    <NewLink />
  </details>
</Doorway>

<style>
  section {
    display: grid;
    gap: 18px;
    padding-top: 20px;
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .quiet {
    color: var(--mut);
  }
  summary {
    cursor: pointer;
    color: var(--mut);
  }
  details p {
    margin: 10px 0;
  }
</style>
