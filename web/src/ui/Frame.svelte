<script lang="ts">
  import type { Snippet } from "svelte";
  import Brand from "./Brand.svelte";
  import Dot from "./Dot.svelte";
  import Icon from "./Icon.svelte";
  import type { NavItem } from "./nav";
  import SkipLink from "./SkipLink.svelte";

  type Props = {
    /** Beside the name, such as "Admin". */
    note?: string;
    /** Four at most: on a phone they share one row with the assistant, which
        stands before the last of them. */
    items: readonly NavItem[];
    current: string;
    /** Icons only, to give a story the room. */
    slim?: boolean;
    /** The page fills the space itself: no padding, no scrolling here. */
    bare?: boolean;
    /** On a phone, no navigation either: the page has its own way back. A page with a
        `WayBack` in it needs no word of this. */
    alone?: boolean;
    /** Under the navigation on a computer, such as open stories. Hidden on a
        phone and when slim, so nothing may be reachable only from here. */
    aside?: Snippet;
    /** A `Strip` above the navigation on a phone, back to the story somebody is in. */
    strip?: Snippet;
    /** The assistant's `Helper`, on every page. */
    helper?: Snippet;
    children: Snippet;
  };

  let { note, items, current, slim = false, bare = false, alone = false, aside, strip, helper, children }: Props = $props();
  let main: HTMLElement;
</script>

<div class={["frame", { slim, alone, helped: helper }]}>
  <SkipLink to={() => main} />
  <header class="side">
    <div class="brand"><Brand {note} /></div>
    {#if strip}<div class="strip">{@render strip()}</div>{/if}
    <nav aria-label="Main">
      <ul>
        {#each items as item (item.id)}
          <li>
            <a href={item.href} aria-current={item.id === current ? "page" : undefined}>
              <span class="icon"><Icon name={item.icon} size={20} />{#if item.dot}<Dot />{/if}</span>
              <span>{item.label}{#if item.dot}<span class="unseen">. {item.dot}</span>{/if}</span>
            </a>
          </li>
        {/each}
      </ul>
    </nav>
    {#if aside && !slim}<div class="aside">{@render aside()}</div>{/if}
  </header>
  <main bind:this={main} tabindex="-1" class={{ bare }}>{@render children()}</main>
  {@render helper?.()}
</div>

<style>
  .frame {
    /* What the assistant's button needs to stand in the row like the others. */
    --item-high: 46px;
    --item-way: row;
    --item-gap: 13px;
    --item-pad: 12px;
    --item-size: 15.5px;
    position: relative;
    display: grid;
    grid-template-columns: 204px minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    height: 100dvh;
    overflow: clip;
  }
  .slim {
    --item-high: 58px;
    --item-way: column;
    --item-gap: 2px;
    --item-pad: 0px;
    --item-size: 13px;
    grid-template-columns: 76px minmax(0, 1fr);
  }
  .side {
    padding: 18px 10px;
    overflow-y: auto;
    background: var(--bar);
    color: var(--mut);
    scrollbar-color: var(--line) transparent;
    scrollbar-width: thin;
  }
  .brand {
    padding: 0 10px;
    margin-bottom: 18px;
  }
  .brand :global(small) {
    display: block;
    margin-left: 0;
  }
  a {
    display: flex;
    flex-direction: var(--item-way);
    align-items: center;
    justify-content: var(--item-put, start);
    gap: var(--item-gap);
    height: var(--item-high);
    margin-bottom: 2px;
    padding: 0 var(--item-pad);
    border-radius: var(--r);
    color: inherit;
    font: 600 var(--item-size) / 1.15 var(--knob-font);
    text-decoration: none;
  }
  .slim {
    --item-put: center;
  }
  a:hover {
    color: var(--ink);
  }
  nav {
    position: relative;
    anchor-scope: --here;
  }
  a[aria-current] {
    color: var(--onhere);
    anchor-name: --here;
  }
  /* Behind the page that is open. It glides along to the next one. */
  nav:has([aria-current])::before {
    content: "";
    position: absolute;
    inset: anchor(top) anchor(right) anchor(bottom) anchor(left);
    border-radius: var(--r);
    background: var(--here);
    position-anchor: --here;
    transition: inset var(--calm) var(--ease);
  }
  @supports not (anchor-name: --here) {
    nav:has([aria-current])::before {
      display: none;
    }
    a[aria-current] {
      background: var(--here);
    }
  }
  li {
    position: relative;
  }
  .strip {
    display: none;
  }
  .icon {
    position: relative;
    display: grid;
    --dot-top: -3px;
    --dot-right: -7px;
  }
  .side :global(:focus-visible) {
    outline-offset: -3px;
  }
  a[aria-current]:focus-visible {
    outline-color: var(--onhere);
  }
  /* Something says at once that it was tapped, also on a slow phone. */
  a:active {
    background: color-mix(in srgb, var(--ink) 14%, #0000);
  }
  .aside {
    margin: 22px -10px 0;
  }
  /* The assistant's own button stands in the gap before the last one. */
  @supports (anchor-name: --here) {
    .helped:has(> :global(.opener)) li:last-child {
      padding-top: calc(var(--item-high) + 2px);
      anchor-name: --keeper;
    }
  }
  main {
    position: relative;
    padding: 24px 28px 60px;
    overflow-y: auto;
    outline: 0;
    scrollbar-color: var(--edge) transparent;
    scrollbar-width: thin;
  }
  main.bare {
    padding: 0;
    overflow: clip;
  }
  .slim .brand {
    display: grid;
    justify-content: center;
    padding: 0;
  }
  .slim .brand :global(span) {
    display: none;
  }

  /* On a phone the navigation is a row under the thumb. */
  @media (max-width: 640px) {
    .frame,
    .slim {
      --item-high: 56px;
      --item-way: column;
      --item-gap: 2px;
      --item-pad: 0px;
      --item-put: center;
      --item-size: var(--tab-size);
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: minmax(0, 1fr) auto;
    }
    main {
      grid-area: 1 / 1;
      padding: 16px 16px 30px;
    }
    .side {
      z-index: 2;
      grid-area: 2 / 1;
      padding: 0 0 env(safe-area-inset-bottom);
      overflow: visible;
      box-shadow: var(--bar-rise);
    }
    .brand,
    .slim .brand,
    .aside {
      display: none;
    }
    .strip {
      display: block;
    }
    ul {
      display: grid;
      grid-auto-columns: minmax(0, 1fr);
      grid-auto-flow: column;
    }
    .helped:has(> :global(.opener)) ul {
      grid-template-columns: repeat(5, minmax(0, 1fr));
    }
    .helped:has(> :global(.opener)) li:last-child {
      grid-column: 5;
      padding-top: 0;
    }
    a {
      margin: 0;
      border-radius: 0;
    }
    nav:has([aria-current])::before {
      border-radius: 0;
    }
    .alone .side,
    .frame:has(> main :global(.way-back)) .side {
      display: none;
    }
    /* The assistant is a round button in the corner then, for the keyboard and in older browsers. */
    main:not(.bare):has(:global(.way-back)) {
      padding-bottom: 84px;
    }
  }
</style>
