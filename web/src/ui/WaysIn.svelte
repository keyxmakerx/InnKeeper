<script lang="ts" module>
  /** One way to begin a story. */
  export type Way = { id: string; name: string; line?: string; src?: string };
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import { followUnfolding } from "./unfold";

  type Props = {
    ways: readonly Way[];
    /** The id of the one that is unfolded. */
    open: string | undefined;
    onadd?: () => void;
    /** Draws the unfolded one: its name, its first message, where it is. */
    opened: Snippet<[Way]>;
  };

  let { ways, open = $bindable(), onadd, opened }: Props = $props();

  let place: HTMLElement;
  const way = $derived(ways.find((one) => one.id === open));
  const follow = followUnfolding(() => place);
  $effect(() => follow(way?.id));
</script>

<section aria-label="Ways in" bind:this={place}>
  <h2>How it begins</h2>
  <ul>
    {#each ways as one (one.id)}
      <li>
        <button
          type="button"
          data-row={one.id}
          aria-expanded={one === way}
          onclick={() => (open = one === way ? undefined : one.id)}
        >
          {#if one.src}<span class="picture"><img src={one.src} alt="" /></span>{/if}
          <span class="words">
            <b>{one.name || "A way in with no name"}</b>
            {#if one.line}<span>{one.line}</span>{/if}
          </span>
        </button>
      </li>
    {/each}
    {#if onadd}
      <li class="add">
        <button type="button" onclick={onadd}><Icon name="add" size={16} />Add a way in</button>
      </li>
    {/if}
  </ul>
  {#if way}
    <div class="opened" role="group" aria-label={way.name} data-open tabindex="-1">
      {@render opened(way)}
    </div>
  {/if}
</section>

<style>
  section {
    margin-top: 26px;
  }
  h2 {
    margin-bottom: 12px;
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
    gap: 10px;
  }
  button {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    height: 100%;
    min-height: 62px;
    padding: 12px 14px;
    border-radius: var(--r);
    background: var(--soft);
    text-align: left;
  }
  button:active {
    opacity: 0.7;
  }
  .picture {
    display: grid;
    flex: none;
    place-items: center;
    overflow: hidden;
    width: 58px;
    height: 58px;
    border-radius: var(--r-face);
  }
  [aria-expanded="true"] {
    outline: 2.5px solid var(--acc);
    outline-offset: -2px;
  }
  img {
    width: 100%;
    height: 100%;
  }
  .words {
    min-width: 0;
  }
  b,
  .words span {
    display: block;
    overflow-wrap: anywhere;
  }
  b {
    font: 600 16px/1.25 var(--ui);
  }
  button:hover b {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  .words span {
    margin-top: 3px;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.3;
  }
  .add button {
    gap: 8px;
    background: none;
    box-shadow: inset 0 0 0 1px var(--edge);
    font-weight: 600;
  }
  .add button:hover {
    background: var(--soft);
  }
  .opened {
    margin-top: 14px;
    padding: 18px 22px 22px;
    scroll-margin-top: 10px;
    border-radius: var(--r-big);
    outline: 0;
    background: linear-gradient(color-mix(in srgb, var(--acc) 13%, var(--panel)), var(--panel) 120px);
    box-shadow: var(--low);
    animation: come var(--calm) var(--ease);
  }
  @media (max-width: 640px) {
    .opened {
      margin-inline: -16px;
      padding: 16px;
      border-radius: 0;
    }
  }
</style>
