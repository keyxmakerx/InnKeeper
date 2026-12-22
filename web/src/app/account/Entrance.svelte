<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "../../ui/Button.svelte";
  import { noteActivity } from "../vault";
  import { here, lookAgain, start } from "./account.svelte";
  import ChangedVault from "./ChangedVault.svelte";
  import Doorstep, { hasEntered } from "./Doorstep.svelte";
  import SignIn from "./SignIn.svelte";
  import SignUp from "./SignUp.svelte";
  import Unlock from "./Unlock.svelte";
  import UseCode from "./UseCode.svelte";

  /** The app. It is there only while the vault is open. */
  let { children }: { children: Snippet } = $props();

  // An invite is /join#… because browsers never send that part to a server.
  let invite = $state(readInvite());
  const place = $derived(here.place);

  function readInvite() {
    return location.pathname === "/join" ? location.hash.slice(1) : undefined;
  }

  $effect(() => {
    if (place.at === "open") hasEntered();
  });

  // The invite is used up, or belongs to someone who already has an account. The
  // app reads the address when it appears, so this has to come first.
  $effect.pre(() => {
    if (place.at !== "open" || invite === undefined) return;
    invite = undefined;
    history.replaceState(null, "", "/");
  });

  const active = () => void noteActivity().catch(() => {});
  const seen = () => {
    if (document.visibilityState === "visible") void lookAgain();
  };

  void start();
</script>

<svelte:window onpointerdown={active} onkeydown={active} onhashchange={() => (invite = readInvite())} />
<svelte:document onvisibilitychange={seen} />

{#if place.at === "open"}
  {@render children()}
{:else if place.at === "starting"}
  <p class="unseen" role="status">Opening…</p>
{:else if place.at === "failed"}
  <Doorstep title="Nobody answers">
    <p>The server did not answer. Your stories are safe, and this usually passes.</p>
    <div class="actions"><Button look="main" onclick={start}>Try again</Button></div>
  </Doorstep>
{:else if place.at === "locked"}
  <Unlock account={place.account} signOutFailed={place.signOutFailed} />
{:else if place.at === "recovery"}
  <UseCode />
{:else if place.at === "changed"}
  <ChangedVault />
{:else if invite !== undefined}
  {#key invite}<SignUp {invite} />{/key}
{:else}
  <SignIn />
{/if}
