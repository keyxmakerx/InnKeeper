<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "../../ui/Button.svelte";
  import { noteActivity } from "../vault";
  import { here, lookAgain, start } from "./account.svelte";
  import AgreeFirst from "./AgreeFirst.svelte";
  import ChangedVault from "./ChangedVault.svelte";
  import Doorstep, { hasEntered } from "./Doorstep.svelte";
  import ConfirmEmail from "./ConfirmEmail.svelte";
  import { forgetInvite, takeInvite } from "./invite";
  import ResetPassword from "./ResetPassword.svelte";
  import SignIn from "./SignIn.svelte";
  import SignUp from "./SignUp.svelte";
  import { forgetToken, takeToken } from "./token";
  import Unlock from "./Unlock.svelte";
  import OtherWays from "./OtherWays.svelte";

  /** The app. It is there only while the vault is open. */
  let { children }: { children: Snippet } = $props();

  const CONFIRM = "/confirm-email";
  const RESET = "/reset";

  let invite = $state(takeInvite());
  let confirming = $state(takeToken(CONFIRM));
  let resetting = $state(takeToken(RESET));
  const place = $derived(here.place);

  function leaveInvite() {
    forgetInvite();
    invite = undefined;
    history.replaceState(null, "", "/");
  }

  function leaveConfirming() {
    forgetToken(CONFIRM);
    confirming = undefined;
    history.replaceState(null, "", "/");
  }

  function leaveResetting() {
    forgetToken(RESET);
    resetting = undefined;
    history.replaceState(null, "", "/");
  }

  /** Another link was opened in this tab. */
  function moved() {
    invite = takeInvite();
    confirming = takeToken(CONFIRM);
    resetting = takeToken(RESET);
  }

  $effect(() => {
    if (place.at === "open") hasEntered();
  });

  // The invite is used up, or belongs to someone who already has an account. The
  // app reads the address when it appears, so this has to come first.
  $effect.pre(() => {
    if (place.at === "open" && invite !== undefined) leaveInvite();
  });

  const active = () => void noteActivity().catch(() => {});
  const seen = () => {
    if (document.visibilityState === "visible") void lookAgain();
  };

  void start();
</script>

<svelte:window onpointerdown={active} onkeydown={active} onhashchange={moved} />
<svelte:document onvisibilitychange={seen} />

{#if place.at === "starting"}
  <p class="unseen" role="status">Opening…</p>
{:else if resetting !== undefined}
  {#key resetting}
    <ResetPassword token={resetting} open={place.at === "open"} onleave={leaveResetting} />
  {/key}
{:else if confirming !== undefined && place.at !== "out" && place.at !== "failed"}
  {#key confirming}<ConfirmEmail token={confirming} onleave={leaveConfirming} />{/key}
{:else if place.at === "open" && !place.account.agreed}
  <AgreeFirst account={place.account} />
{:else if place.at === "open"}
  {@render children()}
{:else if place.at === "failed"}
  <Doorstep title="Nobody answers">
    <p>The server did not answer. Your stories are safe, and this usually passes.</p>
    <div class="actions"><Button look="main" onclick={start}>Try again</Button></div>
  </Doorstep>
{:else if place.at === "locked"}
  <!-- Another person starts with an empty page. -->
  {#key place.account.user}
    <Unlock
      account={place.account}
      unopened={place.copies !== undefined}
      signOutFailed={place.signOutFailed}
      brokenOff={place.brokenOff}
    />
  {/key}
{:else if place.at === "recovery"}
  <OtherWays {...place} />
{:else if place.at === "changed"}
  <ChangedVault signOutFailed={place.signOutFailed} />
{:else if invite !== undefined}
  {#key invite}<SignUp {invite} onsignin={leaveInvite} />{/key}
{:else}
  <SignIn
    reason={place.at === "out" && place.deleted
      ? "Your account is deleted, and this browser has forgotten your stories."
      : confirming === undefined
      ? undefined
      : "This link works only in the browser where you asked for it, while you are signed in there. Sign in here to send a new one from Settings."}
  />
{/if}
