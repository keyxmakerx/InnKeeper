<script lang="ts">
  import type { Snippet } from "svelte";
  import Brand from "./Brand.svelte";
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
              <Icon name={item.icon} size={20} /><span>{item.label}</span>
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
    background: var(--wine);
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
    padding: 0 20px;
    color: inherit;
    font-weight: 600;
    text-decoration: none;
  }
  a:hover {
    background: #ffffff12;
  }
  a[aria-current] {
    background: var(--bg);
    color: var(--ink);
  }
  .side :global(:focus-visible) {
    outline-color: var(--lamplight);
    outline-offset: -3px;
  }
  a[aria-current]:focus-visible {
    outline-color: var(--acc);
  }
  .aside {
    margin-top: 26px;
  }
  main {
    position: relative;
    padding: 26px 30px 90px;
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
  .slim a {
    flex-direction: column;
    justify-content: center;
    gap: 2px;
    min-height: 58px;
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
      grid-row: 1;
    }
    .side {
      grid-row: 2;
      padding: 0 0 env(safe-area-inset-bottom);
      overflow: visible;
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
      padding: 0;
      font-size: 13px;
      line-height: 1.2;
    }
    a[aria-current] {
      background: none;
      box-shadow: inset 0 3px var(--lamplight);
      color: var(--lamplight);
    }
    a[aria-current]:focus-visible {
      outline-color: var(--lamplight);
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
      padding: 18px 16px 46px;
    }
  }
</style>
