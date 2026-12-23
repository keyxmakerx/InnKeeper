<script lang="ts">
  import { onMount } from "svelte";
  import type { AdminAccount } from "../protocol/AdminAccount";
  import Button from "../ui/Button.svelte";
  import Notice from "../ui/Notice.svelte";
  import TopFrame from "../ui/TopFrame.svelte";
  import DeskPages from "./DeskPages.svelte";
  import { desk } from "./desk.svelte";
  import AgreeFirst from "./door/AgreeFirst.svelte";
  import SetUp from "./door/SetUp.svelte";
  import SignIn from "./door/SignIn.svelte";
  import Ready from "./setup/Ready.svelte";
  import Welcome from "./setup/Welcome.svelte";

  // The code from `innkeeper admin-code` is /admin#setup=… because browsers never
  // send that part to a server.
  const START = "#setup=";
  let hash = $state(location.hash);
  const setup = $derived(hash.startsWith(START) ? hash.slice(START.length) : undefined);

  onMount(() => desk.open());

  function made(account: AdminAccount, next: string) {
    // The code is used up, so it need not stay in the address.
    history.replaceState(null, "", next);
    hash = location.hash;
    desk.enter(account);
  }
</script>

<svelte:window onhashchange={() => (hash = location.hash)} />

{#if desk.place.at === "setup"}
  <Welcome
    only={desk.place.only}
    done={(account) => made(account, "#ready")}
    restored={() => desk.open()}
  />
{:else if setup !== undefined && desk.place.at !== "opening" && desk.place.at !== "unreachable"}
  {#key setup}
    <SetUp code={setup} done={(account) => made(account, location.pathname)} />
  {/key}
{:else if desk.place.at === "desk" && !desk.place.account.agreed}
  <AgreeFirst account={desk.place.account} />
{:else if desk.place.at === "desk" && hash === "#ready"}
  <Ready />
{:else if desk.place.at === "desk"}
  <DeskPages account={desk.place.account} page={hash.slice(1)} />
{:else if desk.place.at === "door"}
  <SignIn ended={desk.place.ended} />
{:else}
  <TopFrame note="Admin">
    {#if desk.place.at === "opening"}
      <p>Opening…</p>
    {:else}
      <h1>The server did not answer</h1>
      <Notice look="problem">Check that InnKeeper is running, then try again.</Notice>
      <p><Button look="main" icon="retry" onclick={() => desk.open()}>Try again</Button></p>
    {/if}
  </TopFrame>
{/if}
