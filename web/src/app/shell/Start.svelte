<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { address } from "./address";
  import { type Inside, screens } from "./screens";

  let inside: Inside = $props();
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

  {#if Stories}<Stories {...inside} />{/if}

  {#if Examples}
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
