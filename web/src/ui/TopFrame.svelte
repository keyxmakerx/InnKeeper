<script lang="ts">
  import type { Snippet } from "svelte";
  import Brand from "./Brand.svelte";
  import Icon from "./Icon.svelte";
  import type { NavItem } from "./nav";
  import SkipLink from "./SkipLink.svelte";

  type Props = {
    /** Beside the name, such as "Admin". */
    note?: string;
    /** Leave out before sign-in. */
    items?: readonly NavItem[];
    current?: string;
    children: Snippet;
  };

  let { note, items = [], current, children }: Props = $props();
  let main: HTMLElement;
</script>

<!-- Tools rather than stories: a bar along the top and a page that scrolls. -->
<SkipLink to={() => main} />
<header>
  <Brand {note} />
  {#if items.length}
    <nav aria-label="Main">
      <ul>
        {#each items as item (item.id)}
          <li>
            <a href={item.href} aria-current={item.id === current ? "page" : undefined}>
              <Icon name={item.icon} />{item.label}
            </a>
          </li>
        {/each}
      </ul>
    </nav>
  {/if}
</header>
<main bind:this={main} tabindex="-1">{@render children()}</main>

<style>
  header {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 28px;
    padding: 9px 28px;
    background: var(--bar);
    box-shadow: var(--bar-fall);
    color: var(--mut);
  }
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  a {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    padding: 0 14px;
    border-radius: var(--r);
    color: inherit;
    font: 600 15.5px/1.2 var(--knob-font);
    text-decoration: none;
  }
  a:hover {
    color: var(--ink);
  }
  a[aria-current] {
    background: var(--here);
    color: var(--onhere);
  }
  a[aria-current]:focus-visible {
    outline-color: var(--onhere);
  }
  main {
    width: min(1080px, 100%);
    margin-inline: auto;
    padding: 28px;
    outline: 0;
  }
  @media (max-width: 640px) {
    header {
      padding: 12px 8px 8px;
    }
    header :global(strong) {
      padding: 0 10px;
    }
    a {
      padding: 0 10px;
    }
    a :global(svg) {
      display: none;
    }
    main {
      padding: 22px 16px;
    }
  }
</style>
