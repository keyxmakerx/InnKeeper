<script lang="ts">
  import Button from "./Button.svelte";
  import Icon from "./Icon.svelte";

  type Props = {
    /** What was asked, in the person's own words. */
    asked: string;
    /** Each change, in words. One that is off is not kept. */
    steps: { id: string; label: string; on: boolean }[];
    onkeep: () => void;
    onundo: () => void;
    /** Goes back to the words, to say it differently. */
    onchange: () => void;
  };
  let { asked, steps = $bindable(), onkeep, onundo, onchange }: Props = $props();
  const isAny = $derived(steps.some((one) => one.on));
  /** With a new list, because whoever holds it may only notice that. */
  function tick(id: string, on: boolean) {
    steps = steps.map((one) => (one.id === id ? { ...one, on } : one));
  }
</script>

<!-- The assistant's draft of a map. It shows on the map, and nothing is saved before "Keep". -->
<section aria-label="What Keeper would change">
  <p class="asked"><Icon name="lamp" size={18} /><span>“{asked}”</span></p>
  <ul>
    {#each steps as step (step.id)}
      <li><label><input type="checkbox" checked={step.on} onchange={(event) => tick(step.id, event.currentTarget.checked)} /><span><Icon name={step.on ? "done" : "add"} size={16} />{step.label}</span></label></li>
    {/each}
  </ul>
  <p class="mut">Nothing is saved yet. {isAny ? "Tap what you don’t want." : "Tick what you want."}</p>
  <div class="end">
    <Button onclick={onundo}>Undo</Button>
    <Button onclick={onchange}>Change it</Button>
    <Button look="main" icon="done" disabled={!isAny} onclick={onkeep}>Keep</Button>
  </div>
</section>

<style>
  section {
    display: grid;
    gap: 9px;
    width: min(100%, 540px);
    margin: 0 auto;
    padding: 14px;
    border-radius: var(--r-big);
    background: var(--panel);
    box-shadow: 0 3px 24px #0004;
  }
  .asked {
    display: flex;
    align-items: center;
    gap: 8px;
    font: 600 18px/1.25 var(--head);
    overflow-wrap: anywhere;
  }
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
    max-height: 156px;
    overflow-y: auto;
  }
  label {
    position: relative;
    display: block;
  }
  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
  }
  li span {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    padding: 0 14px;
    border: 1.5px dashed var(--edge);
    border-radius: var(--r);
    color: var(--mut);
    font-weight: 600;
  }
  input:checked + span {
    border: 1.5px solid var(--acc);
    background: color-mix(in srgb, var(--acc) 13%, #0000);
    color: var(--ink);
  }
  input:focus-visible + span {
    outline: 3px solid var(--acc);
    outline-offset: 2px;
  }
  .mut {
    color: var(--mut);
    font-size: 15px;
  }
  .end {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }
  .end > :global(:first-child) {
    margin-right: auto;
  }
  @media (max-width: 640px) {
    section {
      border-radius: var(--r-big) var(--r-big) 0 0;
    }
  }
</style>
