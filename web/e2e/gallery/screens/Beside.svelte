<script lang="ts">
  import Agreed from "../../../src/ui/Agreed.svelte";
  import Button from "../../../src/ui/Button.svelte";
  import type { Speaker } from "../../../src/ui/cast";
  import Dialog from "../../../src/ui/Dialog.svelte";
  import WishLine from "../../../src/ui/WishLine.svelte";
  import WriteTabs from "../../../src/ui/WriteTabs.svelte";
  import { art } from "../faces";

  const cast: Speaker[] = [
    { id: "ottoline", name: "Ottoline", accent: "teal", src: art.ottoline },
    { id: "tam", name: "Tam", accent: "blue", src: art.tam },
    { id: "halden", name: "Halden", accent: "red", src: art.halden },
    { id: "bartholomew", name: "Bartholomew", accent: "green" },
    { id: "ilse", name: "Ilse", accent: "green", src: art.ilse },
    { id: "maren", name: "Maren", accent: "pink", src: art.maren },
  ];
  let beside = $state(false);
  let line = $state("They may try the cellar door tonight, but it stays shut.");
  let reader = $state("narrator");
  let lasts = $state(false);
  let sheet = $state(false);
  let held = $state(["No spiders. Not even small ones."]);
</script>

<h1>Beside the story</h1>
<div class="col">
  <WriteTabs {beside} playing="Sam" suggests dot="A new answer" onchange={(to) => (beside = to)} />
  {#each held as one, index (index)}
    <WishLine line={one} label="Always holds" to="Everyone" onchange={(to) => (held[index] = to)} onremove={() => held.splice(index, 1)} />
  {/each}
  <Agreed lines={[line]} onchange={(to) => (line = to)} bind:reader bind:lasts people={cast.slice(0, 3)} />
  <div><Button aria-haspopup="dialog" onclick={() => (sheet = true)}>With many people</Button></div>
</div>
<Dialog title="Beside the story" bind:open={sheet}>
  <Agreed lines={[line]} onchange={(to) => (line = to)} reader="maren" lasts people={cast} narrator={false} />
</Dialog>

<style>
  .col {
    display: grid;
    gap: 14px;
    max-width: 379px;
    margin-top: 14px;
  }
</style>
