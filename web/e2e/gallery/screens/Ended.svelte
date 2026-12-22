<script lang="ts">
  import Banner from "../../../src/ui/Banner.svelte";
  import Button from "../../../src/ui/Button.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import Parcel from "../../../src/ui/Parcel.svelte";
  import { faces, lantern } from "./data";
  import { personas } from "./players";

  let kept = $state(false);
</script>

<div class="page">
  <Banner kind="Played with Robin and Juno" title={lantern.title} src={lantern.src} line="Robin has ended this story." />
  {#if kept}
    <p class="ok"><Icon name="done" size={19} />Your copy is with your stories. Nobody else is in it now, and Tam and Dario are played by an AI you choose.</p>
    <div class="row"><Button look="main" href="#list">Open my copy</Button></div>
  {:else}
    <p class="lead">You can still read it, and keep a copy as a story of your own <b>until 21 January</b>. After that it is gone from here.</p>
    <Parcel
      kind="Your copy"
      title={lantern.title}
      cast={[faces.wren, faces.ivo, personas.tam, personas.dario]}
      lines={[
        { text: "All 212 messages, as you could read them", on: true },
        { text: "The characters as everyone knows them", on: true },
        { text: "The Ledger and the map, as Mara knows them", on: true },
        { text: "The characters’ secrets, and what the AI remembered", on: false },
      ]}
    />
    <div class="row"><Button look="main" icon="copy" onclick={() => (kept = true)}>Keep a copy</Button><Button href="#together">Read it</Button></div>
  {/if}
</div>

<style>
  .page { display: grid; gap: 18px; max-width: 760px; }
  .lead { font-size: 17px; }
  .row { display: flex; flex-wrap: wrap; gap: 10px; }
  .ok { display: flex; gap: 9px; font-size: 17px; }
  .ok :global(svg) { flex: none; margin-top: 4px; color: var(--ok); }
</style>
