<script lang="ts">
  import { onMount } from "svelte";
  import type { MailSecurity } from "../../protocol/MailSecurity";
  import type { MailSetup } from "../../protocol/MailSetup";
  import type { MailTest } from "../../protocol/MailTest";
  import Button from "../../ui/Button.svelte";
  import Part from "../Part.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Select from "../../ui/Select.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";

  const WAYS = [
    { value: "tls", label: "Encrypted (TLS, usually port 465)" },
    { value: "start_tls", label: "Encrypted (STARTTLS, usually port 587)" },
    { value: "none", label: "Not encrypted" },
  ] as const satisfies readonly { value: MailSecurity; label: string }[];
  const PORTS: Record<MailSecurity, string> = { tls: "465", start_tls: "587", none: "25" };

  const RESULTS: Record<MailTest["result"], string> = {
    sent: "Sent. Look in your mailbox, and in the spam folder too.",
    unreachable:
      "The mail server did not answer. Check the server, the port and the kind of connection.",
    sign_in_refused: "The mail server did not accept the user name and password.",
    refused:
      "The mail server did not take the message. Often it wants another address to send from.",
  };

  let setup = $state.raw<MailSetup>();
  let host = $state("");
  let port = $state(PORTS.tls);
  let security = $state<string>("tls");
  let username = $state("");
  let password = $state("");
  let sender = $state("");
  let removing = $state(false);
  let tested = $state.raw<MailTest["result"]>();
  const loading = new Sending();
  const saving = new Sending({
    bad_request:
      "The server cannot use this. Check the server's name, the port and the address to send from.",
  });
  const testing = new Sending({ not_found: "Save the settings first." });
  const taking = new Sending();

  const plain = $derived(security === "none");
  /** The stored password goes only to where it was entered for. */
  const keeps = $derived(
    setup?.has_password === true &&
      setup.settings?.host === host.trim() &&
      String(setup.settings.port) === port.trim() &&
      setup.settings.security === security &&
      setup.settings.username === username,
  );

  async function read() {
    const found = await desk.call(api.mail);
    if (!found) return;
    setup = found;
    password = "";
    const saved = found.settings;
    host = saved?.host ?? "";
    security = saved?.security ?? "tls";
    port = String(saved?.port ?? PORTS.tls);
    username = saved?.username ?? "";
    sender = saved?.sender ?? "";
  }
  const load = () => loading.run(undefined, read);
  onMount(load);

  async function save() {
    const settings = {
      host: host.trim(),
      port: Number(port),
      security: security as MailSecurity,
      username: (!plain && username) || null,
      sender,
    };
    const change = { settings, password: (settings.username && password) || null };
    if (!(await desk.call(async () => (await api.saveMail(change), true)))) return;
    tested = undefined;
    toast("Saved. Send yourself a test message now.");
    await read();
  }

  const test = async () => {
    tested = undefined;
    tested = (await desk.call(api.testMail))?.result;
  };

  /** Closed first, because the question for proof is a dialog too. */
  async function remove() {
    removing = false;
    await taking.run(undefined, async () => {
      if (!(await desk.call(async () => (await api.removeMail(), true)))) return;
      tested = undefined;
      toast("InnKeeper no longer sends email.");
      await read();
    });
  }
</script>

<h1>Email</h1>
<p class="quiet">
  With a mail server, people can choose a new password by email when they forget theirs. That gives
  back the account. Old stories stay locked until they use a passkey, the old password or their
  recovery code.
</p>
<p class="quiet">
  Links go only to confirmed addresses. Everybody who joined before email was set up has to confirm
  theirs once, in the settings under “Security”. Their start page tells them.
</p>
{#if loading.problem}
  <Notice look="problem">{loading.problem}</Notice>
  <p><Button icon="retry" onclick={load}>Try again</Button></p>
{:else if !setup}
  <p>Opening…</p>
{:else}
  <div class="cols">
    <Part title="Mail server">
    <form aria-label="Mail server" onsubmit={(event) => saving.run(event, save)}>
      {#if !setup.settings}
        <p>None is set up yet. Your email provider lists what to enter here under “SMTP”.</p>
      {/if}
      {#if saving.problem}<Notice look="problem">{saving.problem}</Notice>{/if}
      <TextField
        label="Server"
        hint="Such as smtp.example.com"
        autocomplete="off"
        autocapitalize="none"
        required
        bind:value={host}
      />
      <Select
        label="Connection"
        options={WAYS}
        bind:value={security}
        onchange={() => (port = PORTS[security as MailSecurity])}
      />
      {#if plain}
        <Notice look="warning">
          Anyone on the way to the mail server could read the links and use them to get into an
          account. Choose this only for a mail server on this machine or in your own network.
        </Notice>
      {/if}
      <TextField
        label="Port"
        inputmode="numeric"
        pattern="[0-9]+"
        autocomplete="off"
        required
        bind:value={port}
      />
      {#if !plain}
        <TextField
          label="User name"
          hint="Leave this empty if the server needs none."
          autocomplete="off"
          autocapitalize="none"
          bind:value={username}
        />
        {#if username}
          <!-- Browsers ignore "off" on a password field and fill in a saved password. -->
          <TextField
            label="Password"
            type="password"
            hint={keeps
              ? "One is stored. Leave this empty to keep it."
              : "Many providers want an app password here. It is stored encrypted and never shown again."}
            notLogin
            autocomplete="new-password"
            required={!keeps}
            bind:value={password}
          />
        {/if}
      {/if}
      <TextField
        label="Send from"
        type="email"
        hint="The address people see. Most servers accept only your own."
        autocomplete="off"
        required
        bind:value={sender}
      />
      <div><Button look="main" type="submit" busy={saving.busy}>Save</Button></div>
    </form>
    </Part>

    {#if setup.settings}
      <div>
        <Part title="Try it">
          <p>This sends a message to your own address, with the settings you saved last.</p>
          {#if testing.problem}<Notice look="problem">{testing.problem}</Notice>{/if}
          <div role="status">
            {#if tested}
              <Notice look={tested === "sent" ? "info" : "warning"}>{RESULTS[tested]}</Notice>
            {/if}
          </div>
          <div>
            <Button icon="send" busy={testing.busy} onclick={() => testing.run(undefined, test)}
              >Send a test message</Button
            >
          </div>
        </Part>
        <Part title="Stop sending email">
          <p>
            People who forget their password then need a passkey, or a link for a new password that you
            make for them under “People”.
          </p>
          {#if taking.problem}<Notice look="problem">{taking.problem}</Notice>{/if}
          <div>
            <Button look="danger" busy={taking.busy} onclick={() => (removing = true)}
              >Remove the mail server</Button
            >
          </div>
        </Part>
      </div>
    {/if}
  </div>
{/if}

<Dialog title="Remove the mail server?" bind:open={removing}>
  <p>Its password is deleted too. Links that were already sent work until they run out.</p>
  {#snippet actions()}
    <Button onclick={() => (removing = false)}>Keep</Button>
    <Button look="danger" onclick={remove}>Remove</Button>
  {/snippet}
</Dialog>

<style>
  form {
    display: grid;
    gap: 16px;
  }
  form {
    max-width: 460px;
  }
  .quiet {
    color: var(--mut);
  }
</style>
