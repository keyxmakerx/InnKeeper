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
    background: linear-gradient(95deg, color-mix(in srgb, var(--wine) 88%, #a3452f), var(--wine) 42%);
    color: var(--onwine);
    --wall: light-dark(#4b152642, #33101cb0);
  }
  /* As in Frame: the wine bar fades into the room, and lamplight falls in from above. */
  header::after {
    content: "";
    position: absolute;
    z-index: -1;
    inset: 100% 0 auto;
    height: min(340px, 50dvh);
    background:
      linear-gradient(var(--wall), #0000 24px),
      radial-gradient(110% 130% at 34% -30%, color-mix(in srgb, var(--acc) 15%, #0000), #0000);
    pointer-events: none;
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
  a:focus-visible {
    outline-color: var(--lamplight);
  }
  main {
    width: min(1080px, 100%);
    margin-inline: auto;
    padding: 34px 28px;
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
      font-size: 15px;
    }
    a :global(svg) {
      display: none;
    }
    main {
      padding: 22px 16px;
    }
  }
</style>
