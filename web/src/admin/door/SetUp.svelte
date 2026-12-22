<script lang="ts">
  import type { AdminAccount } from "../../protocol/AdminAccount";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import TextField from "../../ui/TextField.svelte";
  import * as api from "../api";
  import CodeField from "../CodeField.svelte";
  import Command from "../Command.svelte";
  import { Sending } from "../form.svelte";
  import { ADMIN_CODE, words } from "../words";
  import Doorway from "./Doorway.svelte";
  import QrCode from "../../ui/QrCode.svelte";

  let { code, done }: { code: string; done: (account: AdminAccount) => void } = $props();
  let email = $state("");
  let password = $state("");
  let totp = $state("");
  const sending = new Sending({
    bad_request: "The server did not accept that. Check the email address, and wait for a new code.",
    not_found:
      "This link was opened again somewhere else, so the code above no longer counts. Reload this page and scan the new one.",
    conflict: "There is already an admin with this email address.",
  });

  // Once for each time the page opens: every start makes a new secret, and only
  // the last one counts.
  // svelte-ignore state_referenced_locally
  const started = api.startSetup(code);

  const groups = (secret: string) => secret.match(/.{1,4}/g)?.join(" ") ?? secret;
</script>

{#await started}
  <Doorway title="Set up an admin account"><p>Opening…</p></Doorway>
{:then { secret, address }}
  <Doorway title="Set up an admin account">
    <p>
      This account runs the server. It cannot read anyone's stories, and you cannot play with it. To
      play yourself, send yourself an invite afterwards.
    </p>
    <form
      onsubmit={(event) =>
        sending.run(event, async () => done(await api.finishSetup({ code, email, password, totp })))}
    >
      <TextField label="Email" type="email" autocomplete="username" required bind:value={email} />
      <TextField
        label="Password"
        type="password"
        autocomplete="new-password"
        hint="At least 14 characters. Four or five unrelated words work well."
        minlength={14}
        required
        bind:value={password}
      />
      <section aria-labelledby="app">
        <h2 id="app">Your authenticator app</h2>
        <p>
          You need a code from an app such as Aegis, Google Authenticator or a password manager each
          time you sign in. Scan this with it:
        </p>
        <QrCode text={address} label="QR code for your authenticator app" />
        <p>Or type this in by hand: <code>{groups(secret)}</code></p>
      </section>
      <CodeField hint="The six digits that the app shows now." bind:value={totp} />
      {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
      <div>
        <Button look="main" type="submit" busy={sending.busy}>
          {sending.busy ? "Making the account…" : "Make the account"}
        </Button>
      </div>
    </form>
  </Doorway>
{:catch error}
  <Doorway title="This link does not work">
    <Notice look="problem">
      {words(error, {
        not_found: "It works once and for one day, and a newer link replaces it.",
        bad_request: "Part of it may be missing. Copy the whole link.",
      })}
    </Notice>
    <p>To get a new link, run this on the machine that InnKeeper runs on:</p>
    <Command text={ADMIN_CODE} />
    <p><Button href="#">Go to sign-in</Button></p>
  </Doorway>
{/await}

<style>
  section {
    display: grid;
    gap: 12px;
  }
  h2 {
    font-size: 21px;
  }
  code {
    font-size: 14px;
    overflow-wrap: anywhere;
    user-select: all;
  }
</style>
