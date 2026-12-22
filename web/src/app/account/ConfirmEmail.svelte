<script lang="ts">
  import { onMount } from "svelte";
  import Button from "../../ui/Button.svelte";
  import { accountChanged, orSignedOut } from "./account.svelte";
  import { ApiFailure, confirmEmail, linkedEmail } from "./api";
  import Doorstep from "./Doorstep.svelte";
  import { words } from "./words";

  let { token, onleave }: { token: string; onleave: () => void } = $props();
  let step = $state<"looking" | "asking" | "done" | "dead" | "failed">("looking");
  let email = $state("");
  let problem = $state("");
  let busy = $state(false);

  const titles = {
    looking: "One moment",
    asking: "Is this your email address?",
    done: "Your email address is confirmed",
    dead: "This link did not work",
    failed: "That did not work yet",
  };

  /** Somebody else could have asked for this link, so it never confirms by itself. */
  const look = () =>
    attempt(async () => {
      email = await linkedEmail(token);
      step = "asking";
    });

  const confirm = () =>
    attempt(async () => {
      await confirmEmail(token);
      await accountChanged().catch(() => {});
      step = "done";
    });

  async function attempt(work: () => Promise<void>) {
    busy = true;
    try {
      await orSignedOut(work);
    } catch (error) {
      const code = error instanceof ApiFailure && error.code;
      step = code === "not_found" || code === "conflict" ? "dead" : "failed";
      problem = words(error);
    }
    busy = false;
  }

  onMount(look);
</script>

{#key step}
  <Doorstep title={titles[step]}>
    {#if step === "looking"}
      <p role="status">Looking at the link…</p>
    {:else if step === "asking"}
      <p class="email">{email}</p>
      <p>
        Your account will use this address. Whoever can read its mail can choose a new password for
        you, so go on only if it is yours.
      </p>
      <div class="actions">
        <Button look="main" {busy} onclick={confirm}>Yes, it is mine</Button>
        <Button onclick={onleave}>No, change nothing</Button>
      </div>
    {:else if step === "done"}
      <p>If you forget your password, a link to choose a new one goes there.</p>
      <div class="actions"><Button look="main" onclick={onleave}>Go on</Button></div>
    {:else if step === "dead"}
      <p>
        It works once, for a day, and only in the browser where you asked for it. Signing out ends it
        too. You can send a new one from Settings, under Security.
      </p>
      <div class="actions"><Button look="main" onclick={onleave}>Go on</Button></div>
    {:else}
      <p>{problem}</p>
      <div class="actions">
        <Button look="main" {busy} onclick={email ? confirm : look}>Try again</Button>
        <Button onclick={onleave}>Later</Button>
      </div>
    {/if}
  </Doorstep>
{/key}

<style>
  .email {
    font-size: 20px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
</style>
