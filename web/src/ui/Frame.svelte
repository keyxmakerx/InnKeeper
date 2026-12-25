<script lang="ts">
  import type { Snippet } from "svelte";
  import Brand from "./Brand.svelte";
  import Dot from "./Dot.svelte";
  import Icon from "./Icon.svelte";
  import type { NavItem } from "./nav";
  import SkipLink from "./SkipLink.svelte";

  type Props = {
    /** Four at most: on a phone they share one row, with the assistant in the
        middle. */
    items: readonly NavItem[];
    current: string;
    /** Icons only, to give a story the room. */
    slim?: boolean;
    /** The page fills the space itself: no padding, no scrolling here. */
    bare?: boolean;
    /** On a phone, no navigation either: the page has its own way back. */
    alone?: boolean;
    /** Under the navigation on a computer, such as open stories. Hidden on a
        phone and when slim, so nothing may be reachable only from here. */
    aside?: Snippet;
    /** The assistant's `Helper`, on every page. */
    helper?: Snippet;
    children: Snippet;
  };

  let { items, current, slim = false, bare = false, alone = false, aside, helper, children }: Props = $props();
  let main: HTMLElement;
</script>

<div class={["frame", { slim, alone, helped: helper }]}>
  <SkipLink to={() => main} />
  <header class="side">
    <div class="brand"><Brand /></div>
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
    position: relative;
    display: grid;
    grid-template-columns: 216px minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    height: 100dvh;
    overflow: clip;
  }
  .slim {
    grid-template-columns: 72px minmax(0, 1fr);
  }
  .side {
    position: relative;
    padding: 20px 0;
    overflow-y: auto;
    background: linear-gradient(170deg, color-mix(in srgb, var(--wine) 88%, #a3452f), var(--wine) 42%);
    color: var(--onwine);
    scrollbar-color: #ffffff30 transparent;
    scrollbar-width: thin;
  }
  .brand {
    padding: 0 20px;
    margin-bottom: 20px;
  }
  a {
    display: flex;
    align-items: center;
    gap: 13px;
    min-height: 46px;
    margin: 0 10px 2px;
    padding: 0 12px;
    border-radius: var(--r);
    color: inherit;
    font-weight: 600;
    text-decoration: none;
  }
  a:hover {
    background: #ffffff12;
  }
  nav {
    position: relative;
    anchor-scope: --here;
  }
  a[aria-current] {
    color: var(--lamplight);
    anchor-name: --here;
  }
  /* Lamplight behind the page that is open. It glides along to the next one. */
  nav:has([aria-current])::before {
    content: "";
    position: absolute;
    inset: anchor(top) anchor(right) anchor(bottom) anchor(left);
    border-radius: var(--r);
    background: linear-gradient(100deg, #f1cd8638, #f1cd860f);
    position-anchor: --here;
    transition: inset 0.36s var(--ease);
  }
  @supports not (anchor-name: --here) {
    nav:has([aria-current])::before {
      display: none;
    }
    a[aria-current] {
      background: #f1cd8626;
    }
  }
  li {
    position: relative;
  }
  .icon {
    position: relative;
    display: grid;
    --dot-top: -3px;
    --dot-right: -7px;
  }
  .side :global(:focus-visible) {
    outline-color: var(--lamplight);
    outline-offset: -3px;
  }
  .aside {
    margin-top: 26px;
  }
  main {
    position: relative;
    padding: 26px 30px 90px;
    overflow-y: auto;
    outline: 0;
    --wall: light-dark(#4b152642, #33101cb0);
    /* The wine wall fades into the room, and lamplight falls in from above. */
    background:
      linear-gradient(90deg, var(--wall), #0000 24px),
      radial-gradient(110% 460px at 34% -120px, color-mix(in srgb, var(--acc) 15%, #0000), #0000);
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
  .slim a {
    flex-direction: column;
    justify-content: center;
    gap: 2px;
    min-height: 58px;
    margin: 0 5px 2px;
    padding: 0;
    font-size: 13px;
    line-height: 1.1;
  }

  /* On a phone the navigation is a row under the thumb. */
  @media (max-width: 640px) {
    .frame,
    .slim {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: minmax(0, 1fr) auto;
    }
    main {
      grid-area: 1 / 1;
    }
    .frame:not(.alone) main {
      margin-bottom: -20px;
    }
    .side {
      z-index: 2;
      grid-area: 2 / 1;
      padding: 0 0 env(safe-area-inset-bottom);
      overflow: visible;
      border-radius: 20px 20px 0 0;
    }
    /* The page fades out under the navigation, whose corners are round. */
    .frame::after {
      content: "";
      position: relative;
      z-index: 1;
      grid-area: 1 / 1;
      align-self: end;
      height: 48px;
      margin-bottom: -20px;
      background: linear-gradient(#0000, var(--bg) 62%);
      pointer-events: none;
    }
    .alone::after {
      display: none;
    }
    .brand,
    .slim .brand,
    .aside {
      display: none;
    }
    ul {
      display: grid;
      grid-auto-columns: minmax(0, 1fr);
      grid-auto-flow: column;
    }
    a,
    .slim a {
      flex-direction: column;
      justify-content: center;
      gap: 2px;
      min-height: 54px;
      margin: 0;
      padding: 0;
      font-size: 13px;
      line-height: 1.2;
    }
    nav:has([aria-current])::before {
      border-radius: 20px 20px 0 0;
      background: radial-gradient(60% 62% at 50% 0, #f1cd8652, #0000);
    }
    /* The assistant's own button stands in the gap. */
    .helped ul {
      grid-template-columns: repeat(5, minmax(0, 1fr));
    }
    .helped li:nth-child(3) {
      grid-column: 4;
    }
    .helped li:nth-child(4) {
      grid-column: 5;
    }
    .alone .side {
      display: none;
    }
    main {
      --wall: #0000;
      padding: 18px 16px 72px;
    }
  }
</style>
