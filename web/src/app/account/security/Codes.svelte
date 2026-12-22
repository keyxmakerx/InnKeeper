<script lang="ts">
  import { untrack } from "svelte";
  import type { AuthenticatorStart } from "../../../protocol/AuthenticatorStart";
  import Button from "../../../ui/Button.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import QrCode from "../../../ui/QrCode.svelte";
  import Switch from "../../../ui/Switch.svelte";
  import { accountChanged, orSignedOut } from "../account.svelte";
  import { finishAuthenticator, mayHaveWorked, startAuthenticator } from "../api";
  import CodeField from "../CodeField.svelte";
  import { Sending } from "../form.svelte";
  import Keepsake from "../Keepsake.svelte";
  import type { FormProps } from "./form";
  import { proving, Who } from "./proof.svelte";
  import WhoFields from "./WhoFields.svelte";
  import { proofWords } from "./words";

  /** Turns codes on, or moves them to another app. */
  let { account, passkey, onclose }: FormProps = $props();

  const who = new Who(untrack(() => account));
  let started = $state.raw<AuthenticatorStart>();
  let backup = $state.raw<string[]>();
  let code = $state("");
  let saved = $state(false);
  let lost = $state(false);
  const sending = new Sending(() =>
    started
      ? {
          bad_request: "That code isn't right. Check the clock of your phone and try the next one.",
          not_found: "That took too long. Close this and start again.",
          confirm_needed: "That took too long. Close this and start again.",
        }
      : proofWords(who, account.authenticator),
  );

  async function start() {
    started = await orSignedOut(() => proving(account, who, startAuthenticator));
    who.clear();
  }

  async function finish() {
    await orSignedOut(async () => {
      try {
        if (started) backup = await finishAuthenticator(started.ticket, code);
      } catch (error) {
        lost = mayHaveWorked(error);
        throw error;
      } finally {
        code = "";
      }
      // The codes are on already, so a failure here must not hide the backup codes.
      await accountChanged().catch(() => {});
    });
  }

  const file = $derived({
    name: "innkeeper-backup-codes.txt",
    text: `InnKeeper backup codes for ${location.host}\n\n${backup?.join("\n")}\n\nEach works once, in place of the code from your authenticator app.\n`,
  });
</script>

{#if backup}
  <form
    onsubmit={(event) => {
      event.preventDefault();
      onclose();
    }}
  >
    <Notice>Codes are on. From now on, signing in with your password asks for one. Devices that are signed in
      already stay signed in: you can sign them out below.</Notice>
    <p>
      Save these backup codes too. If you lose your phone, each of them works once in place of a
      code. Keep them somewhere other than your phone.
    </p>
    <Keepsake label="Backup codes" parts={backup} long text={backup.join("\n")} {file} />
    <Switch
      look="box"
      label="I have saved these codes"
      hint="They are not shown again."
      required
      bind:checked={saved}
    />
    <div class="actions"><Button look="main" type="submit">Done</Button></div>
  </form>
{:else if started}
  <form onsubmit={(event) => sending.run(event, finish)}>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    {#if lost}
      <Notice look="warning" title="Codes may already be on">
        Keep the entry in your app. Close this to see how it stands, and then get new backup codes.
      </Notice>
    {/if}
    <p>Scan this with an authenticator app, such as the one in your password manager.</p>
    <QrCode text={started.address} label="QR code for your authenticator app" />
    <p>Can't scan it? Type this into the app: <code>{started.secret}</code></p>
    <CodeField backup={false} bind:value={code} />
    <div class="actions">
      <Button look="main" type="submit" busy={sending.busy}>
        {account.authenticator ? "Move my codes" : "Turn codes on"}
      </Button>
      <Button disabled={sending.busy} onclick={onclose}>{lost ? "Close" : "Cancel"}</Button>
    </div>
  </form>
{:else}
  <form onsubmit={(event) => sending.run(event, start)}>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    {#if account.authenticator}
      <p>This replaces the app you use now and all your backup codes.</p>
    {/if}
    <WhoFields {account} {who} {passkey} />
    <div class="actions">
      <Button look="main" type="submit" busy={sending.busy}>
        {sending.busy ? "Checking…" : "Next: scan a code"}
      </Button>
      <Button disabled={sending.busy} onclick={onclose}>Cancel</Button>
    </div>
  </form>
{/if}

<style>
  code {
    font: 600 15px/1.5 ui-monospace, monospace;
    overflow-wrap: anywhere;
  }
</style>
