<script lang="ts">
  import Button from "../../../src/ui/Button.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import Portrait from "../../../src/ui/Portrait.svelte";
  import Settle from "../../../src/ui/Settle.svelte";
  import { faces } from "./data";

  const matters = [
    { id: "line", name: "In one line", here: "Runs the Lantern Inn. Copper hair, dry humour, hard to lie to.", there: "Runs the Lantern Inn. Copper hair, dry humour, and a very long memory.", both: true },
    { id: "talk", name: "How she talks", here: "Dry and gentle. Asks questions she knows the answers to.", there: "Dry and gentle. Never raises her voice, and never has to.", both: true },
    { id: "importance", name: "How important she is", here: "Critical", there: "Important" },
  ];
  let picks = $state<Partial<Record<string, "here" | "there" | "both">>>({});
  let done = $state(false);
  const left = $derived(matters.filter(({ id }) => !picks[id]).length);
</script>

<div class="page">
  {#if done}
    <div class="end">
      <Portrait {...faces.wren} size="large" />
      <h1>Wren is whole again</h1>
      <p>Both devices will have the same from now on.</p>
      <div class="row"><Button look="main" href="#list">Back to the story</Button><Button onclick={() => { picks = {}; done = false; }}>Look at it again</Button></div>
    </div>
  {:else}
    <header>
      <Portrait {...faces.wren} size="large" />
      <div><h1>Wren was changed in two places</h1><p class="mut">6 other changes fitted together by themselves. These {matters.length} did not: choose what stays.</p></div>
    </header>
    <Settle {matters} {picks} onpick={(next) => (picks = next)} sides={{ here: { title: "On this computer", when: "today, 21:20" }, there: { title: "On your phone", when: "today, 21:14" } }} />
    <div class="foot">
      <Button look="main" disabled={left > 0} onclick={() => (done = true)}>Keep these</Button>
      <p class="mut" role="status">{left ? `${left} still to choose` : "All chosen"}</p>
      <p class="mut wait"><Icon name="info" size={16} />You can go on playing. Nothing is lost until you choose.</p>
    </div>
  {/if}
</div>

<style>
  .page { max-width: 860px; }
  header { display: flex; align-items: center; gap: 20px; margin-bottom: 20px; }
  h1 { font-size: 36px; }
  .mut { color: var(--mut); }
  .row { display: flex; flex-wrap: wrap; gap: 10px; }
  .foot { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; padding-top: 20px; }
  .wait { display: flex; gap: 8px; flex-basis: 100%; font-size: 15px; }
  .wait :global(svg) { flex: none; margin-top: 4px; }
  .end { display: grid; justify-items: start; gap: 14px; max-width: 520px; }
  @media (max-width: 640px) { h1 { font-size: 28px; } header { align-items: flex-start; gap: 14px; } }
</style>
