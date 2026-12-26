<script lang="ts" module>
  import type { Accent } from "./theme";

  export interface Face {
    id: string;
    name: string;
    src?: string;
    accent?: Accent;
    /** Leads to them, while nobody is chosen here. */
    href?: string;
  }
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import Portrait from "./Portrait.svelte";
  import { voiceClass } from "./theme";

  type Props = {
    /** Read aloud, such as "Your people". */
    label: string;
    items: readonly Face[];
    /** A place is wider than a face. */
    shape?: "face" | "place";
    /** One of them is chosen here, by its id. */
    choosing?: boolean;
    value?: string;
    onchange?: (id: string) => void;
    onclick?: (id: string) => void;
    /** Without the names below. They are still read aloud. */
    bare?: boolean;
    /** At the front, such as a button to add one. */
    first?: Snippet;
  };

  let {
    label,
    items,
    shape = "face",
    choosing = false,
    value = $bindable(),
    onchange,
    onclick,
    bare = false,
    first,
  }: Props = $props();
  const name = $props.id();
</script>

<!-- To choose from, all are fetched at once: a log would show how far somebody scrolled. -->
{#snippet look(one: Face)}
  <span class={["view", { unlit: shape === "place" && !one.src }]}>
    {#if shape === "face"}<Portrait name={one.name} src={one.src} accent={one.accent} size="full" eager={choosing} />
    {:else if one.src}<img src={one.src} alt="" loading={choosing ? "eager" : "lazy"} decoding="async" />{/if}
  </span>
  <span class={["called", { unseen: bare }]}>{one.name}</span>
{/snippet}

<!-- People or places side by side, in one row that scrolls sideways. -->
<svelte:element
  this={choosing ? "fieldset" : "ul"}
  class={["faces", shape]}
  aria-label={choosing ? undefined : label}
  role={choosing ? undefined : "list"}
>
  {#if choosing}<legend class="unseen">{label}</legend>{/if}
  {#if first}<svelte:element this={choosing ? "div" : "li"} class="one">{@render first()}</svelte:element>{/if}
  {#each items as one (one.id)}
    {#if choosing}
      <label class={["one", voiceClass(one.accent ?? "gray")]}>
        <input type="radio" {name} value={one.id} bind:group={value} onchange={() => onchange?.(one.id)} />
        {@render look(one)}
      </label>
    {:else}
      <li class={["one", voiceClass(one.accent ?? "gray")]}>
        {#if one.href}<a href={one.href}>{@render look(one)}</a>
        {:else if onclick}<button type="button" onclick={() => onclick(one.id)}>{@render look(one)}</button>
        {:else}{@render look(one)}{/if}
      </li>
    {/if}
  {/each}
</svelte:element>

<style>
  .faces {
    --wide: 80px;
    display: flex;
    gap: 12px;
    min-width: 0;
    margin: -4px;
    padding: 4px 4px 8px;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-color: var(--edge) transparent;
    scrollbar-width: thin;
  }
  .place {
    --wide: 116px;
  }
  .one {
    position: relative;
    flex: none;
    width: var(--wide);
  }
  a,
  button {
    display: block;
    width: 100%;
    border-radius: var(--r-face);
    color: inherit;
    text-align: inherit;
    text-decoration: none;
  }
  .view {
    display: block;
    border-radius: var(--r-face);
    transition: filter 0.3s;
  }
  .place .view {
    height: 78px;
    overflow: hidden;
  }
  .view :global(.face) {
    font-size: 34px;
  }
  img {
    width: 100%;
    height: 100%;
  }
  .one:hover .view {
    filter: brightness(1.1) saturate(1.06);
  }
  .one:active :is(.view, .called) {
    opacity: 0.7;
  }
  .called {
    display: -webkit-box;
    overflow: hidden;
    margin-top: 6px;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    font: 500 13.5px/1.2 var(--ui);
    text-align: center;
    overflow-wrap: anywhere;
  }
  label {
    cursor: pointer;
  }
  input {
    position: absolute;
    z-index: 1;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  :checked ~ .view {
    outline: 3px solid var(--acc);
    outline-offset: -1px;
  }
  :checked ~ .called {
    color: var(--acc);
    font-weight: 700;
  }
  :focus-visible ~ .view {
    outline: 3px solid var(--ink);
    outline-offset: 1px;
  }
  /* The row ends at the edge of the screen, so that a cut face says there is more. */
  @media (max-width: 640px) {
    .faces {
      margin-right: -16px;
      padding-right: 16px;
      scrollbar-width: none;
    }
  }
</style>
