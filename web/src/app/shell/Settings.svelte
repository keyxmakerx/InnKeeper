<script lang="ts">
  import { onDestroy } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import OptionCards from "../../ui/OptionCards.svelte";
  import Panel from "../../ui/Panel.svelte";
  import Segments from "../../ui/Segments.svelte";
  import SourceLink from "../../ui/SourceLink.svelte";
  import Switch from "../../ui/Switch.svelte";
  import { type Lines, type Look, lookNames, looks } from "../../ui/theme";
  import { here, lock, signOut } from "../account";
  import { Taste } from "../taste/taste.svelte";
  import { address } from "./address";
  import { type Inside, screens } from "./screens";
  import { chooseLines, chooseLook, chooseMovement, chooseTheme, savedLook, savedMovement, savedTheme } from "./theme";

  let { account, data }: Inside = $props();

  // svelte-ignore state_referenced_locally
  const taste = new Taste(data);
  onDestroy(() => taste.close());

  const themes = [
    { value: "system", label: "Device" },
    { value: "picture", label: "Story" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
  ] as const;
  const lookCards = looks.map((value) => ({ value, ...lookNames[value] }));
  let theme = $state(savedTheme());
  let look = $state(savedLook());
  const lineKinds = [
    { value: "text", label: "Text" },
    { value: "cards", label: "Cards" },
    { value: "bubbles", label: "Bubbles" },
  ] as const;
  /** The page knows, also when nobody has picked yet. */
  const linesNow = () => document.documentElement.dataset.lines as Lines;
  let lines = $state(linesNow());
  function pickLook(to: Look) {
    chooseLook(to);
    lines = linesNow();
  }
  let moves = $state(savedMovement());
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

<div class="settings">
  <h1>Settings</h1>
  {#if taste.waiting}
    <div class="first"><Button icon="star" href={address.worth()}>Worth a look</Button></div>
  {/if}

  <div class="panels">
    <Panel title="Account" icon="person">
      <p>Signed in as <b>{account.email}</b></p>
      <div class="row">
        <Button icon="lock" onclick={lock}>Lock</Button>
        <Button icon="leave" busy={leaving} onclick={askToLeave}>Sign out</Button>
      </div>
      <p class="mut">
        Both close your stories in every tab. After locking, your {account.password ? "password" : "passkey"} opens them again.
      </p>
    </Panel>

    <Panel title="How it looks" line="Only for this device." icon="moon">
      <OptionCards label="Look" options={lookCards} bind:value={look} onchange={pickLook} />
      <div>
        <Segments label="Lines of a story" options={lineKinds} bind:value={lines} onchange={chooseLines} />
      </div>
      <div>
        <Segments label="Light or dark" options={themes} bind:value={theme} onchange={chooseTheme} />
      </div>
      <p class="mut">With “Story” it is light when the picture of your story is bright. The colours follow that picture either way.</p>
      <Switch
        label="Movement"
        hint="Things glide, rise and slide into place."
        bind:checked={moves}
        onchange={() => chooseMovement(moves)}
      />
    </Panel>

    {#if screens.services}
      <Panel title="AI services" icon="key">
        <p>Which AI writes with you, with your own keys or on your own computer.</p>
        <div><Button icon="key" href={address.services}>AI services</Button></div>
      </Panel>
    {/if}

    {#if screens.taste}
      <Panel title="Your taste" icon="heart">
        <p>What you enjoy in a story and what you are tired of, whoever you play.</p>
        <div><Button icon="heart" href={address.taste}>Your taste</Button></div>
      </Panel>
    {/if}

    <Panel title="Security" icon="shield">
      <p>What opens your stories, codes from your phone and where you are signed in.</p>
      <div><Button icon="shield" href={address.security}>Security settings</Button></div>
    </Panel>
  </div>

  <SourceLink />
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
    gap: 22px;
    max-width: 980px;
  }
  .panels {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
    gap: 16px;
  }
  .first {
    margin-top: 14px;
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
  b {
    overflow-wrap: anywhere;
  }
</style>
