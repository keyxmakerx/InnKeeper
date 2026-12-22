<script lang="ts">
  import { onMount } from "svelte";
  import Button from "../ui/Button.svelte";
  import Notice from "../ui/Notice.svelte";
  import TopFrame from "../ui/TopFrame.svelte";
  import DeskPages from "./DeskPages.svelte";
  import { desk } from "./desk.svelte";
  import SetUp from "./door/SetUp.svelte";
  import SignIn from "./door/SignIn.svelte";

  // The code from the server's log is /admin#setup=… because browsers never
  // send that part to a server.
  const START = "#setup=";
  let hash = $state(location.hash);
  const setup = $derived(hash.startsWith(START) ? hash.slice(START.length) : undefined);

  onMount(() => desk.open());
</script>

<svelte:window onhashchange={() => (hash = location.hash)} />

{#if setup !== undefined}
  {#key setup}
    <SetUp
      code={setup}
      done={(account) => {
        // The code is used up, so it need not stay in the address.
        history.replaceState(null, "", location.pathname);
        hash = "";
        desk.enter(account);
      }}
    />
  {/key}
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
