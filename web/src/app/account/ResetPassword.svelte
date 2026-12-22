<script lang="ts">
  import { onMount } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
  import { resetPassword } from "./account.svelte";
  import { ApiFailure, resetNeedsCode } from "./api";
  import CodeField from "./CodeField.svelte";
  import Doorstep from "./Doorstep.svelte";
  import { Sending } from "./form.svelte";
  import NewPassword from "./NewPassword.svelte";
  import { STAY_HINT, STAY_LABEL } from "./words";

  type Props = {
    token: string;
    /** Somebody's stories are open in this browser. */
    open: boolean;
    onleave: () => void;
  };

  let { token, open, onleave }: Props = $props();
  let codeNeeded = $state(false);
  let dead = $state(false);
  let password = $state("");
  let code = $state("");
  let trusted = $state(false);
  const sending = new Sending({ forbidden: "That code isn't right. Try the next one." });

  async function unlessDead(work: () => Promise<unknown>) {
    try {
      await work();
    } catch (error) {
      if (!(error instanceof ApiFailure) || error.code !== "not_found") throw error;
      dead = true;
    }
  }

  onMount(() => {
    // Any other failure shows up again when the form is sent.
    unlessDead(async () => (codeNeeded = await resetNeedsCode(token))).catch(() => {});
  });

  async function reset() {
    try {
      await unlessDead(() => resetPassword(token, password, code, trusted));
    } finally {
      code = "";
    }
    if (!dead) onleave();
  }
</script>

{#if dead}
  <Doorstep title="This link no longer works">
    <p>
      It works once, for 30 minutes. If you used it already, your new password counts. Otherwise ask
      for another link.
    </p>
    <div class="actions"><Button look="main" onclick={onleave}>Go on</Button></div>
  </Doorstep>
{:else}
  <Doorstep title="Choose a new password">
    {#if open}
      <Notice look="warning" title="Your stories are open in this browser right now">
        They lock when the password changes. After that you need your recovery code, a passkey or the
        password from before. If you have none of them, don't go on.
      </Notice>
    {:else}
      <p>
        It brings back your account. Your stories stay locked until your recovery code, a passkey or
        the password from before opens them.
      </p>
    {/if}
    <form onsubmit={(event) => sending.run(event, reset)}>
      {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
      <NewPassword label="New password" personal={[]} bind:value={password} />
      {#if codeNeeded}<CodeField bind:value={code} />{/if}
      <Switch look="box" label={STAY_LABEL} hint={STAY_HINT} bind:checked={trusted} />
      <div class="actions">
        <Button look="main" type="submit" busy={sending.busy}>
          {sending.busy ? "Setting…" : "Set password"}
        </Button>
        <Button disabled={sending.busy} onclick={onleave}>Cancel</Button>
      </div>
    </form>
  </Doorstep>
{/if}
