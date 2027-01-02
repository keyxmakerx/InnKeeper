<script lang="ts">
  import { onDestroy } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Row from "../../ui/Row.svelte";
  import SourceLink from "../../ui/SourceLink.svelte";
  import WayBack from "../../ui/WayBack.svelte";
  import { here, lock, signOut } from "../account";
  import { Taste } from "../taste/taste.svelte";
  import { address, type SettingsPage } from "./address";
  import HowItLooks from "./HowItLooks.svelte";
  import Reading from "./Reading.svelte";
  import { type Inside, screens } from "./screens";

  let { account, data, page }: Inside & { page?: SettingsPage | undefined } = $props();

  // Where there is room, one of them always stands beside the list. The same width as below.
  const room = new MediaQuery("min-width: 961px");
  const beside = $derived(page ?? "look");
  const marked = $derived(room.current ? beside : page);

  // svelte-ignore state_referenced_locally
  const taste = new Taste(data);
  onDestroy(() => taste.close());

  let leaving = $state(false);

  /** Undefined if they could not be counted. */
  let unsent = $state<number>();
  let asking = $state(false);

  async function askToLeave() {
    leaving = true;
    // One more try to send what exists only here, but not for long: whoever
    // signs out wants to go.
    const enough = new Promise((resolve) => setTimeout(resolve, 5000));
    await Promise.race([data.sync().catch(() => {}), enough]);
    unsent = await data.unsent().catch(() => undefined);
    if (unsent === 0) return leave();
    leaving = false;
    asking = true;
  }

  async function leave() {
    asking = false;
    leaving = true;
    // Signing out takes this screen away, and what was passed to it.
    const store = data;
    await signOut();
    // Whoever signs in next begins at the start. Without a connection the
    // person stays signed in, and here.
    if (here.place.at !== "out") return;
    history.replaceState(null, "", address.start);
    // Signing out on a page before the app keeps the encrypted copy, because
    // nobody could be asked there about changes that were not sent.
    await store.forget();
  }
</script>

<div class={["settings", { inside: page }]}>
  <div class="list">
    <header>
      <h1>Settings</h1>
      <p class="mut who">{account.email}</p>
    </header>
    {#if taste.waiting}
      <div><Button icon="star" href={address.worth()}>Worth a look</Button></div>
    {/if}
    <nav aria-label="Settings">
      <Row
        icon="palette"
        title="How it looks"
        line="Velvet, Block or Ink, light or dark"
        href={address.look}
        current={marked === "look"}
      />
      <Row
        icon="book"
        title="Reading"
        line="Text size, speed and movement"
        href={address.reading}
        current={marked === "reading"}
      />
      {#if screens.services}
        <Row
          icon="computer"
          title="AI services"
          line="Which AI writes with you, with your own keys or on your own computer"
          href={address.services}
        />
      {/if}
      {#if screens.taste}
        <Row
          icon="heart"
          title="Your taste"
          line="What you enjoy in a story and what you are tired of"
          href={address.taste}
        />
      {/if}
      {#if screens.tired}
        <Row
          icon="rubber"
          title="Words you’re tired of"
          line="What nobody in a story opens with any more"
          href={address.tired}
        />
      {/if}
      {#if screens.levels}
        <Row
          icon="quill"
          title="SFW, NSFW and Edge"
          line="What the levels mean, and what you want in all your SFW stories"
          href={address.levels}
        />
      {/if}
      {#if screens.close}
        <Row
          icon="moon"
          title="NSFW"
          line="How it goes when people get close, and who may make the first move"
          href={address.nsfw}
        />
        <Row icon="flame" title="Edge" line="What comes on top in your Edge stories" href={address.edge} />
      {/if}
      {#if screens.trash}
        <Row
          icon="remove"
          title="Trash can"
          line="What you deleted in the last 30 days, and the way to bring it back"
          href={address.trash}
        />
      {/if}
      <Row
        icon="shield"
        title="Security"
        line="What opens your stories, where you are signed in, and a copy of everything"
        href={address.security}
      />
      {#if screens.bring}
        <Row icon="box" title="Bring in a chat" line="From SillyTavern" href={address.bring} />
      {/if}
    </nav>
    <div class="row">
      <Button icon="lock" onclick={lock}>Lock</Button>
      <Button icon="leave" busy={leaving} onclick={askToLeave}>Sign out</Button>
    </div>
    <p class="mut">
      Both close your stories in every tab. After locking, your {account.password ? "password" : "passkey"} opens them again.
    </p>
    <SourceLink />
  </div>

  <section class="page">
    {#if page}<div class="back"><WayBack label="Settings" href={address.settings} /></div>{/if}
    {#if beside === "look"}
      <HowItLooks />
    {:else}
      <Reading />
    {/if}
  </section>
</div>

<Dialog
  bind:open={asking}
  title={unsent === undefined
    ? "There may be changes that are only on this device"
    : "Some changes are only on this device"}
>
  <p>
    {#if unsent === undefined}
      InnKeeper could not check whether everything reached the server. Signing out deletes what
      did not, for good.
    {:else}
      {unsent === 1 ? "One change has" : `${unsent} changes have`} not reached the server yet.
      Signing out deletes {unsent === 1 ? "it" : "them"} for good.
    {/if}
    To keep everything, stay signed in until you have a connection again.
  </p>
  {#snippet actions()}
    <Button look="danger" onclick={leave}>Sign out and delete</Button>
    <Button look="main" onclick={() => (asking = false)}>Stay signed in</Button>
  {/snippet}
</Dialog>

<style>
  .settings {
    display: grid;
    grid-template-columns: minmax(300px, 400px) minmax(0, 560px);
    align-items: start;
    gap: 20px 56px;
  }
  .list {
    display: grid;
    gap: 18px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .mut {
    color: var(--mut);
    font-size: 14px;
  }
  .who {
    overflow-wrap: anywhere;
  }
  .page {
    display: grid;
    gap: 22px;
    padding: 24px 26px 28px;
    border-radius: var(--r-big);
    background: var(--panel);
  }
  .back {
    display: none;
    margin-bottom: -14px;
  }
  /* One at a time where there is no room for both. */
  @media (max-width: 960px) {
    .settings {
      grid-template-columns: minmax(0, 560px);
    }
    .settings:not(.inside) .page,
    .inside .list {
      display: none;
    }
    .page {
      padding: 0;
      background: none;
    }
    .back {
      display: block;
    }
  }
</style>
