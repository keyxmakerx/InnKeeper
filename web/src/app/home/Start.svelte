<script lang="ts">
  import { onDestroy, onMount, untrack } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Dot from "../../ui/Dot.svelte";
  import Front from "../../ui/Front.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { ConfirmReminder } from "../account";
  import { showPicture } from "../../ui/picture";
  import inn from "../../ui/scenes/inn.webp";
  import { Pictures } from "../chat/pictures.svelte";
  import { whenPlayed } from "../chat/when";
  import SearchStories from "../search/SearchStories.svelte";
  import type { SavedService } from "../ai/mine.svelte";
  import { listGlobalModels } from "../ai/global";
  import { address } from "../shell/address";
  import { type Inside, screens } from "../shell/screens";
  import JoinedStories from "../together/JoinedStories.svelte";
  import { OwnStories } from "./own-stories.svelte";
  import People from "./People.svelte";
  import Stories from "./Stories.svelte";

  let { worth, ...inside }: Inside & { worth: boolean } = $props();

  const stories = untrack(() => new OwnStories(inside.data));
  const pictures = untrack(() => new Pictures(inside.data));
  /** What the page begins with: the story played last, or else the first in the list. */
  const front = $derived(stories.last ?? stories.rows.find(({ place }) => !place.archived));
  const frontLine = $derived(
    front && ((stories.now?.story === front.id && stories.now.line) || whenPlayed(front.played, Date.now())),
  );
  $effect(() => pictures.want([front?.picture]));
  /** Without a picture of its own, the painted room that one sees while playing it. */
  const scene = $derived(front && (front.picture ? pictures.src(front.picture) : inn));
  $effect(() => void showPicture(scene, front?.colours));
  onDestroy(() => {
    void showPicture(undefined);
    stories.close();
    pictures.close();
  });

  /** After a fresh start, until it is opened again. Missing until it is known. */
  let locked = $state<boolean>();
  let searching = $state(false);
  /** Names of the AI services for replies. Missing until they are known. */
  let offered = $state.raw<string[]>();
  let own = $state.raw<string[]>();
  const none = $derived(offered?.length === 0 && own?.length === 0);

  async function lookAtOwn() {
    const services = await inside.data.list<SavedService>("provider");
    // Of one that does not open nobody can say what it is.
    const names = services.flatMap((one) => (one.state === "open" ? [one.content.name] : []));
    own = names.length > 0 || services.length === 0 ? names : undefined;
  }
  onMount(() => {
    let last = 0;
    const look = () => {
      const now = ++last;
      inside.data.lockedAway("chat").then(
        (vaults) => {
          if (now === last) locked = vaults.size > 0;
        },
        // It closed, and the page goes with it.
        () => {},
      );
    };
    look();
    lookAtOwn().catch(() => {});
    listGlobalModels().then(
      (models) => {
        const writing = models.filter(({ purpose }) => purpose === "chat");
        offered = [...new Set(writing.map(({ service_name }) => service_name))];
      },
      // Then the page claims nothing.
      () => {},
    );
    return inside.data.subscribe((changes) => {
      if (changes.some(({ collection }) => collection === "chat")) look();
      if (changes.some(({ collection }) => collection === "provider")) lookAtOwn().catch(() => {});
    });
  });

  const listed = (names: readonly string[]) =>
    new Intl.ListFormat("en-GB", { type: "conjunction" }).format(names);

  const { examples: Examples } = screens;
  let ready: HTMLElement;
  function pick() {
    ready.scrollIntoView({ behavior: "smooth", block: "start" });
    ready.focus({ preventScroll: true });
  }
</script>

{#snippet services()}
  <section aria-labelledby="ai">
    <h2 id="ai">Who writes the replies</h2>
    <p>
      Characters speak through an AI service. It reads the parts of a story it needs to answer.
    </p>
    <p>
      {#if offered?.length}This server offers <b>{listed(offered)}</b>.{/if}
      {#if own?.length}You have added <b>{listed(own)}</b>.{/if}
      {#if none}
        There is none here yet. Add one of your own, or ask whoever runs this server to offer one.
      {:else if !own?.length}
        You can add one of your own.
      {/if}
    </p>
    <div><Button icon="key" href={address.services}>AI services</Button></div>
  </section>
{/snippet}

<div class="start">
  {#if front}
    <Front title={front.name} line={frontLine} src={scene}>
      <Button look="main" icon="play" href={address.play(front.id)}>
        {front.played ? "Carry on" : "Begin"}
      </Button>
      <Button href={address.newStory()}>New story</Button>
    </Front>
  {:else if stories.ready}
    <header>
      <h1>Your stories</h1>
      {#if stories.rows.length === 0}<p class="line">Nothing here yet</p>{/if}
    </header>
    {#if stories.rows.length === 0}
      <div class="melts painted"><img src={inn} alt="" /></div>
      <p class="how">Open a story that is ready to play, or begin with an empty room.</p>
    {/if}
    <div class="do">
      <Button look="main" onclick={pick}>Pick a story</Button>
      <Button href={address.newStory()}>Write my own</Button>
    </div>
  {/if}

  {#if worth}
    <a class="worth" href={address.worth()}><span class="mark"><Dot /></span>Worth a look, when you like</a>
  {/if}

  {#if locked}
    <Notice title="Your stories from before are still here, locked">
      <p>If you find your old recovery code, password or passkey, you can open them again.</p>
      <Button small href={address.security}>Open what is locked</Button>
    </Notice>
  {:else if locked === false}
    <ConfirmReminder account={inside.account} security={address.security} />
  {/if}
  {#if none}{@render services()}{/if}

  {#if front}<h2>Your stories</h2>{/if}
  <SearchStories data={inside.data} bind:searching>
    <Stories data={inside.data} {stories} {pictures} />
    <JoinedStories {...inside} />
  </SearchStories>

  <!-- Beside what was found, the rest would look like more of it. -->
  <div class="rest" hidden={searching}>
    <People data={inside.data} stories={stories.rows} {pictures} />
    <section aria-labelledby="examples">
      <h2 id="examples" tabindex="-1" bind:this={ready}>Ready to play</h2>
      <Examples {...inside} />
    </section>
    <div><Button icon="scroll" href={address.bring}>Bring in a chat from SillyTavern</Button></div>
    {#if !none}{@render services()}{/if}
  </div>
</div>

<style>
  .start,
  .rest:not([hidden]) {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 28px;
  }
  /* The picture at the top runs to the edge of the window, all else stays readable. */
  .start {
    grid-template-columns: minmax(0, 1080px) minmax(0, 1fr);
    gap: 28px 0;
  }
  .start > :global(*) {
    grid-column: 1;
  }
  .start > :global(.front) {
    grid-column: 1 / -1;
  }
  /* No story and nothing to search: no gap either. */
  .start > :global(.stories:not(:has(*))) {
    display: none;
  }
  .how {
    margin-top: -16px;
  }
  .start > h2 {
    margin-bottom: -14px;
  }
  section {
    display: grid;
    gap: 14px;
  }
  .line {
    margin-top: 4px;
    color: var(--mut);
  }
  .painted {
    height: clamp(200px, 34vh, 320px);
    margin-top: -12px;
    overflow: hidden;
    border-radius: var(--r-pic);
  }
  .painted img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: -12px;
  }
  .worth {
    display: inline-flex;
    align-items: center;
    justify-self: start;
    gap: 12px;
    min-height: 44px;
    margin: -8px 0;
    color: var(--ink);
    text-decoration: none;
  }
  .worth:hover {
    text-decoration: underline;
  }
  h2 {
    outline: 0;
  }
  p {
    max-width: 62ch;
  }
</style>
