<script lang="ts">
  import Icon from "./Icon.svelte";
  import Portrait from "./Portrait.svelte";
  import type { Accent } from "./theme";

  type Props = {
    /** Such as "A story". */
    kind: string;
    title: string;
    src?: string;
    /** Who is in it. The first four are shown. */
    cast?: readonly { name: string; src?: string; accent?: Accent }[];
    /** What goes along and what stays behind, as it stands now. */
    lines: readonly { text: string; on: boolean }[];
    /** Short facts about the link, such as "Opens once". */
    facts?: readonly string[];
    /** Nothing of it is shown: the person who got it has not opened it. */
    sealed?: boolean;
  };

  let { kind, title, src, cast = [], lines, facts = [], sealed = false }: Props = $props();
  const shown = $derived(cast.slice(0, 4));
</script>

<!-- The copy that one person gets, as a ticket. It changes with every choice. -->
<div class={["parcel", { sealed }]}>
  <div class="view unlit">
    {#if src}<img {src} alt="" />{/if}
    {#if sealed}
      <span class="seal darkroom"><Icon name="lock" size={34} /></span>
    {:else if shown.length}
      <span class={["cast", { alone: !src }]}>
        {#each shown as one, index (index)}
          <Portrait {...one} size={src ? "small" : "medium"} />
        {/each}
        {#if cast.length > shown.length}<span class="more darkroom">+{cast.length - shown.length}</span>{/if}
      </span>
    {/if}
  </div>
  <div class="tear" aria-hidden="true"></div>
  <div class="stub">
    <p class="kind">{kind}</p>
    <p class="title">{title}</p>
    {#if lines.length}
      <ul>
        {#each lines as { text, on }, index (index)}
          <li class={{ off: !on }}>
            <Icon name={on ? "done" : "close"} size={17} />
            <span>{#if !on}<span class="unseen">Stays behind: </span>{/if}{text}</span>
          </li>
        {/each}
      </ul>
    {/if}
    {#if facts.length}
      <p class="facts">{#each facts as fact, index (index)}<span>{fact}</span>{/each}</p>
    {/if}
  </div>
</div>

<style>
  .parcel {
    /* What stands behind it, for the notches of the tear. */
    --behind: var(--bg);
    position: relative;
    width: 100%;
    overflow: hidden;
    border-radius: var(--r-big);
    background: var(--panel);
    box-shadow: var(--low);
    animation: come var(--calm) var(--ease) backwards;
  }
  .view {
    position: relative;
    display: grid;
    place-items: center;
    aspect-ratio: 16 / 9;
  }
  /* Without a picture there is no reason to be as tall as one. */
  .view:not(:has(> img)) {
    aspect-ratio: auto;
    padding: 26px 14px;
  }
  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    animation: fade 0.6s ease-out;
  }
  .cast {
    position: absolute;
    bottom: 12px;
    left: 14px;
    display: flex;
    align-items: flex-end;
    gap: 5px;
  }
  .cast.alone {
    position: static;
    gap: 8px;
  }
  .more,
  .seal {
    color: var(--lamplight);
  }
  .more {
    margin-left: 4px;
    font-weight: 700;
  }
  .seal {
    display: grid;
    place-items: center;
    width: 84px;
    height: 98px;
    border: 3px solid var(--brass);
    border-radius: var(--r-face);
  }
  .tear {
    position: relative;
    height: 0;
    border-top: 2px dashed var(--edge);
  }
  .tear::before,
  .tear::after {
    content: "";
    position: absolute;
    top: -11px;
    width: 20px;
    height: 20px;
    border-radius: var(--r-round);
    background: var(--behind);
  }
  .tear::before {
    left: -10px;
  }
  .tear::after {
    right: -10px;
  }
  .stub {
    display: grid;
    gap: 4px;
    padding: 16px 20px 18px;
  }
  .kind {
    color: var(--mut);
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .title {
    overflow-wrap: anywhere;
    font: 700 24px/1.12 var(--head);
  }
  ul {
    display: grid;
    gap: 6px;
    margin-top: 10px;
  }
  li {
    display: flex;
    gap: 9px;
    line-height: 1.35;
    /* A line that changes with a choice is new, and shows it. */
    animation: come 0.35s var(--ease);
  }
  li :global(svg) {
    flex: none;
    margin-top: 2px;
    color: var(--ok);
  }
  .off {
    color: var(--mut);
  }
  .off :global(svg) {
    color: var(--mut);
  }
  .facts {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 12px;
  }
  .facts span {
    padding: 3px 10px;
    border-radius: var(--r-pill);
    background: var(--mark);
    color: var(--onmark);
    font-size: 13px;
    font-weight: 700;
  }
  @media (max-width: 640px) {
    .view {
      aspect-ratio: 16 / 7.5;
    }
    .title {
      font-size: 22px;
    }
  }
</style>
