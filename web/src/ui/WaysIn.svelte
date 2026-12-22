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
  <ul>
    {#each ways as one (one.id)}
      <li>
        <button
          type="button"
          data-row={one.id}
          aria-expanded={one === way}
          onclick={() => (open = one === way ? undefined : one.id)}
        >
          <span class="picture">
            {#if one.src}<img src={one.src} alt="" />{:else}<Icon name="door" size={24} />{/if}
          </span>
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
    margin-top: 20px;
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
    gap: 14px 18px;
  }
  button {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 62px;
    border-radius: var(--r);
    text-align: left;
  }
  .picture {
    display: grid;
    flex: none;
    place-items: center;
    overflow: hidden;
    width: 92px;
    height: 62px;
    border-radius: var(--r);
    background: var(--soft);
    color: var(--mut);
  }
  [aria-expanded="true"] .picture {
    outline: 2.5px solid var(--acc);
    outline-offset: 2px;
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
    font: 700 18px/1.1 var(--head);
  }
  button:hover b {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  .words span {
    margin-top: 1px;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.3;
  }
  .add button {
    justify-content: center;
    gap: 6px;
    border-radius: var(--r);
    background: color-mix(in srgb, var(--soft) 55%, #0000);
    color: var(--acc);
    font-size: 14px;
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
    /* A row to swipe, so that People is not far down. */
    ul {
      display: flex;
      gap: 16px;
      margin: 0 -16px;
      padding: 3px 16px;
      overflow-x: auto;
      scrollbar-width: none;
      scroll-padding: 16px;
    }
    li {
      flex: 0 0 250px;
    }
    .add {
      flex-basis: 150px;
    }
    .opened {
      margin-inline: -16px;
      padding: 16px;
      border-radius: 0;
    }
  }
</style>
