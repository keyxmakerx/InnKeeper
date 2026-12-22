<script lang="ts">
  import { onMount } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import SearchStories from "../search/SearchStories.svelte";
  import { address } from "./address";
  import { type Inside, screens } from "./screens";

  let inside: Inside = $props();
  /** After a fresh start, until it is opened again. */
  let locked = $state(false);
  let searching = $state(false);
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
    return inside.data.subscribe((changes) => {
      if (changes.some(({ collection }) => collection === "chat")) look();
    });
  });

  const { stories: Stories, services } = screens;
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

  {#if Stories}<SearchStories data={inside.data} bind:searching><Stories {...inside} /></SearchStories>{/if}

  <!-- Beside what was found, the rest would look like more of it. -->
  {#if screens.bring && !searching}
    <div><Button icon="scroll" href={address.bring}>Bring in a chat from SillyTavern</Button></div>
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
        Characters speak through an AI service. Whoever runs this server may offer one, and you
        can add your own. It reads the parts of a story it needs to answer.
      </p>
      <div><Button icon="key" href={address.services}>AI services</Button></div>
    </section>
  {/if}

  {#if !Stories && !Examples}
    <p>There is nothing to play yet. Stories arrive with the next update.</p>
  {/if}
</div>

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
  p {
    max-width: 62ch;
  }
</style>
