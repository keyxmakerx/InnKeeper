<script lang="ts">
  import { onMount } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import NewStory from "../chat/NewStory.svelte";
  import SearchStories from "../search/SearchStories.svelte";
  import type { SavedService } from "../ai/mine.svelte";
  import { listGlobalModels } from "../ai/global";
  import { address } from "./address";
  import { type Inside, screens } from "./screens";

  let inside: Inside = $props();
  /** After a fresh start, until it is opened again. */
  let locked = $state(false);
  let writing = $state(false);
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

  const { stories: Stories, joinedStories: JoinedStories, services } = screens;
  // An example leads to its beginning.
  const Examples = screens.begin && screens.examples;
</script>

<div class="start">
  <h1>Your stories</h1>
  <Notice look="warning" title="This is a first try">
    InnKeeper is still being built, and stories you make now may be lost in an update. Keep
    nothing here that you would miss.
  </Notice>

  {#if locked}
    <Notice title="Your stories from before are still here, locked">
      <p>If you find your old recovery code, password or passkey, you can open them again.</p>
      <Button small href={address.security}>Open what is locked</Button>
    </Notice>
  {/if}

  {#if Stories}
    <SearchStories data={inside.data} bind:searching>
      <Stories {...inside} />
      {#if JoinedStories}<JoinedStories {...inside} />{/if}
    </SearchStories>
  {/if}

  <!-- Beside what was found, the rest would look like more of it. -->
  {#if (screens.write || screens.bring) && !searching}
    <div class="more">
      {#if screens.write}
        <Button icon="edit" onclick={() => (writing = true)}>Write a story of your own</Button>
      {/if}
      {#if screens.bring}
        <Button icon="scroll" href={address.bring}>Bring in a chat from SillyTavern</Button>
      {/if}
    </div>
  {/if}

  {#if Examples && !searching}
    <section aria-labelledby="examples">
      <h2 id="examples">Stories to try</h2>
      <p>Open one and it becomes yours to play and change.</p>
      <Examples {...inside} />
    </section>
  {/if}

  {#if services}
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
  {/if}

  {#if !Stories && !Examples}
    <p>There is nothing to play yet. Stories arrive with the next update.</p>
  {/if}
</div>
{#if writing}<NewStory data={inside.data} onclose={() => (writing = false)} />{/if}

<style>
  .start {
    display: grid;
    gap: 26px;
    max-width: 1080px;
  }
  section {
    display: grid;
    gap: 10px;
  }
  .more {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  p {
    max-width: 62ch;
  }
</style>
