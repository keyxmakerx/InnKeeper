<script lang="ts">
  import type { Speaker } from "./cast";
  import Doorway from "./Doorway.svelte";
  import SearchField from "./SearchField.svelte";
  import { voiceClass } from "./theme";

  type Props = {
    cast: readonly Speaker[];
    lit?: string;
    called?: string;
    oncall: (id: string) => void;
  };

  let { cast, lit, called, oncall }: Props = $props();
  let query = $state("");
  const found = $derived(cast.filter(({ name }) => name.toLowerCase().includes(query.trim().toLowerCase())));
</script>

<!-- Everyone in the scene, for when more are here than `Stage` has places for. -->
<p>Choose who answers next. They step onto the stage.</p>
{#if cast.length > 12}<SearchField label="Find someone" bind:value={query} />{/if}
<ul aria-label="Everyone in the scene">
  {#each found as who (who.id)}
    <li class={[voiceClass(who.accent ?? "gray"), { lit: who.id === lit }]}>
      <button
        type="button"
        aria-pressed={who.id === called}
        onclick={() => oncall(who.id)}
      >
        <span class="arch"><Doorway {who} /></span>
        <span class="name">{who.name} <span class="unseen">{who.player ? `is played by ${who.player}` : "answers next"}</span></span>
        {#if who.model}<span class="model">{who.model}</span>{/if}
      </button>
    </li>
  {/each}
</ul>
{#if !found.length}<p role="status">Nobody here is called that.</p>{/if}

<style>
  p {
    margin-bottom: 12px;
    color: var(--mut);
    font-size: 15px;
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
    gap: 16px 10px;
    margin-top: 14px;
  }
  button {
    display: block;
    width: 100%;
    padding-bottom: 4px;
    border-radius: 60px 60px var(--r) var(--r);
    text-align: center;
  }
  button:hover {
    background: var(--soft);
  }
  .arch {
    display: block;
    height: 112px;
    overflow: hidden;
    border: 2px solid transparent;
    border-bottom: 0;
    border-radius: 60px 60px 0 0;
    font-size: 20px;
  }
  .lit .arch {
    border-color: var(--voice);
  }
  [aria-pressed="true"] {
    outline: 3px solid var(--acc);
  }
  .name {
    display: block;
    margin-top: 5px;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }
  .model {
    display: block;
    color: var(--mut);
    font-size: 13px;
  }
</style>
