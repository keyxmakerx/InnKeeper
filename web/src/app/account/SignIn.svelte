<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { JoinInfo } from "../../protocol/JoinInfo";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { type CodeStep, signIn, signInWithPasskey } from "./account.svelte";
  import { ApiFailure, joinInfo } from "./api";
  import AskToJoin from "./AskToJoin.svelte";
  import CodeField from "./CodeField.svelte";
  import Doorstep from "./Doorstep.svelte";
  import ForgotPassword from "./ForgotPassword.svelte";
  import { Sending } from "./form.svelte";
  import { passkeysWork } from "./passkeys";
  import { NO_PASSKEYS_HERE, STAY_HINT, STAY_LABEL } from "./words";

  /** Why they have to sign in first. */
  let { reason }: { reason?: string } = $props();

  let forgot = $state(false);
  let joining = $state(false);
  let info = $state.raw<JoinInfo>();
  let email = $state("");
  let password = $state("");
  let trusted = $state(false);
  let code = $state("");
  let step = $state.raw<CodeStep>();
  let late = $state(false);
  const sending = new Sending();
  const sendingCode = new Sending({ unauthorized: "That code isn't right. Try the next one." });
  const byPasskey = new Sending({
    unauthorized: "This passkey does not belong to an account here.",
    not_found: NO_PASSKEYS_HERE,
  });
  const problem = $derived(sending.problem ?? byPasskey.problem);

  function back() {
    step?.drop();
    step = undefined;
    code = "";
  }

  async function withPassword() {
    byPasskey.problem = undefined;
    late = false;
    step = await signIn(email, password, trusted);
    if (step) password = "";
  }

  async function withCode() {
    try {
      await step?.finish(code);
    } catch (error) {
      code = "";
      if (!(error instanceof ApiFailure) || error.code !== "not_found") throw error;
      late = true;
      back();
    }
  }

  function withPasskey() {
    sending.problem = undefined;
    late = false;
    return signInWithPasskey(trusted);
  }

  // Without an answer the page is as if there were only invites.
  onMount(() => joinInfo().then((said) => (info = said), () => {}));
  onDestroy(() => step?.drop());
</script>

{#if step}
  <Doorstep title="Enter your code">
    <p>Your password is right. Your account also asks for a code.</p>
    <form onsubmit={(event) => sendingCode.run(event, withCode)}>
      {#if sendingCode.problem}<Notice look="problem">{sendingCode.problem}</Notice>{/if}
      <CodeField bind:value={code} />
      <div class="actions">
        <Button look="main" type="submit" busy={sendingCode.busy}>
          {sendingCode.busy ? "Signing in…" : "Sign in"}
        </Button>
        <Button disabled={sendingCode.busy} onclick={back}>Back</Button>
      </div>
    </form>
  </Doorstep>
{:else if forgot}
  <ForgotPassword {email} onback={() => (forgot = false)} />
{:else if joining}
  <AskToJoin sharedAi={info?.shared_ai ?? false} onback={() => (joining = false)} />
{:else}
  <Doorstep title="Sign in">
    {#if reason}<Notice>{reason}</Notice>{/if}
    <form onsubmit={(event) => sending.run(event, withPassword)}>
      {#if late}<Notice look="problem">That took too long. Enter your password again.</Notice>{/if}
      {#if problem}<Notice look="problem">{problem}</Notice>{/if}
      <TextField label="Email" type="email" name="email" autocomplete="username" required bind:value={email} />
      <TextField
        label="Password"
        type="password"
        name="password"
        autocomplete="current-password"
        required
        bind:value={password}
      />
      <Switch look="box" label={STAY_LABEL} hint={STAY_HINT} bind:checked={trusted} />
      <div class="actions">
        <Button look="main" type="submit" busy={sending.busy} disabled={byPasskey.busy}>
          {sending.busy ? "Signing in…" : "Sign in"}
        </Button>
        {#if passkeysWork()}
          <Button
            icon="key"
            busy={byPasskey.busy}
            disabled={sending.busy}
            onclick={(event) => byPasskey.run(event, withPasskey)}
          >
            Use a passkey
          </Button>
        {/if}
      </div>
    </form>
    <div class="ways">
      <button type="button" onclick={() => (forgot = true)}>I forgot my password</button>
      {#if info?.open}
        <button type="button" onclick={() => (joining = true)}>Make an account</button>
      {/if}
    </div>
    <p>
      {#if info?.open}
        New here? Make an account, or open the link of your invite if you have one.
      {:else}
        New here? You need an invite from whoever runs this server. Open its link to begin.
      {/if}
    </p>
    <p>
      Do you run it? The admin account doesn't work here. To play, send yourself an invite from the
      admin pages.
    </p>
  </Doorstep>
{/if}

<style>
  p {
    color: var(--mut);
    font-size: 14.5px;
  }
  .ways {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0 20px;
    margin: -8px 0;
  }
  .ways button {
    min-height: 44px;
    color: var(--acc);
    font-weight: 600;
  }
  .ways button:active {
    opacity: 0.7;
  }
  .ways button:hover {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
</style>
