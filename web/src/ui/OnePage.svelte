<script lang="ts" module>
  import type { IconName } from "./icons";

  export type PageLink = { id: string; label: string; icon: IconName; count?: number };
</script>

<script lang="ts">
  import { type Snippet, tick } from "svelte";
  import Icon from "./Icon.svelte";
  import SearchField from "./SearchField.svelte";

  type Props = {
    title: string;
    /** In the order they stand on the page. Each is a `PagePart` with the same
        id, or anything with `data-part`. */
    parts: readonly PageLink[];
    /** What is searched for. While it holds anything, `found` is shown. */
    query: string;
    /** Where the arrow on a phone goes. */
    back: { label: string; href: string };
    /** On a phone, beside the title: the one thing to do from here. The first part has it
        on the page, so it comes once that is out of sight. */
    action?: Snippet;
    /** Under the links on a computer, such as whether everything is saved. */
    note?: Snippet;
    found: Snippet;
    children: Snippet;
  };

  let {
    title,
    parts,
    query = $bindable(),
    back,
    action,
    note,
    found,
    children,
  }: Props = $props();

  let page: HTMLElement;
  let strip: HTMLElement;
  let here = $state<string>();
  /** Where a jump ended. The last parts may be too short to reach the top. */
  let jumped: number | undefined;

  const searching = $derived(!!query.trim());
  const current = $derived(searching ? undefined : (here ?? parts[0]?.id));

  const part = (id: string) => page.querySelector<HTMLElement>(`[data-part="${CSS.escape(id)}"]`);

  function look() {
    if (searching || page.scrollTop === jumped) return;
    jumped = undefined;
    const line = page.getBoundingClientRect().top + 90;
    let at = parts[0]?.id;
    for (const { id } of parts) {
      const top = part(id)?.getBoundingClientRect().top;
      if (top !== undefined && top < line) at = id;
    }
    if (page.scrollTop + page.clientHeight > page.scrollHeight - 8) at = parts.at(-1)?.id;
    here = at;
  }

  async function jump(id: string) {
    query = "";
    await tick();
    const place = part(id);
    if (!place) return;
    place.scrollIntoView({ block: "start" });
    // So that Tab and a screen reader carry on from there.
    place.querySelector<HTMLElement>("h2[tabindex]")?.focus({ preventScroll: true });
    jumped = page.scrollTop;
    here = id;
  }

  // On a phone the links scroll sideways. Keep the current one in view.
  $effect(() => {
    if (!current) return;
    const link = strip.querySelector<HTMLElement>("[aria-current]");
    if (link) strip.scrollLeft = link.offsetLeft - 60;
  });
</script>

<div class="whole">
  <div class="side">
    <header>
      <a href={back.href} aria-label={back.label}><Icon name="back" size={20} /></a>
      <h1>{title}</h1>
      <div class={["action", { away: current === parts[0]?.id }]}>{@render action?.()}</div>
    </header>
    <div class="search"><SearchField label="Find anything here" bind:value={query} /></div>
    <nav class="parts" aria-label="On this page" bind:this={strip}>
      {#each parts as { id, label, icon, count } (id)}
        <button type="button" aria-current={id === current || undefined} onclick={() => jump(id)}>
          <Icon name={icon} size={18} />{label}
          {#if count !== undefined}<small>{count.toLocaleString()}</small>{/if}
        </button>
      {/each}
    </nav>
    {#if note}<div class="note">{@render note()}</div>{/if}
  </div>
  <div class="page" bind:this={page} onscroll={look}>
    <div class="wide">
      {#if searching}{@render found()}{:else}{@render children()}{/if}
    </div>
  </div>
</div>

<style>
  .whole {
    display: grid;
    grid-template-columns: 236px minmax(0, 1fr);
    height: 100%;
  }
  .side {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 24px 14px;
    overflow-y: auto;
    border-right: 1px solid var(--line);
    border-image: var(--rule-down) 1;
  }
  h1 {
    padding: 0 6px;
    font-size: 23px;
    line-height: 1.08;
    overflow-wrap: anywhere;
  }
  header a,
  .action {
    display: none;
  }
  nav {
    position: relative;
    isolation: isolate;
    anchor-scope: --part;
    display: grid;
    gap: 2px;
  }
  button {
    display: flex;
    align-items: center;
    gap: 11px;
    min-height: 42px;
    padding: 0 10px;
    border-radius: var(--r);
    font-weight: 600;
    text-align: left;
  }
  button > :global(svg) {
    color: var(--mut);
  }
  button:hover {
    background: var(--soft);
  }
  button:active {
    background: var(--line);
  }
  small {
    margin-left: auto;
    color: var(--mut);
    font-size: 14px;
    font-weight: 500;
  }
  [aria-current] {
    color: color-mix(in srgb, var(--acc) 82%, var(--ink));
    anchor-name: --part;
  }
  /* Glides along while the page is read. */
  nav:has([aria-current])::before {
    content: "";
    position: absolute;
    z-index: -1;
    inset: anchor(top) anchor(right) anchor(bottom) anchor(left);
    border-radius: var(--r);
    background: linear-gradient(90deg, color-mix(in srgb, var(--acc) 12%, #0000), color-mix(in srgb, var(--acc) 4%, #0000));
    position-anchor: --part;
    transition: inset 0.32s var(--ease);
  }
  @supports not (anchor-name: --part) {
    nav:has([aria-current])::before {
      display: none;
    }
    [aria-current] {
      background: color-mix(in srgb, var(--acc) 10%, #0000);
    }
  }
  [aria-current] > :global(svg) {
    color: inherit;
  }
  .note {
    padding: 0 10px;
  }
  .page {
    position: relative;
    padding: 0 34px 120px;
    overflow-y: auto;
    scrollbar-color: var(--edge) transparent;
    scrollbar-width: thin;
  }
  .wide {
    max-width: 1040px;
    margin: 0 auto;
  }
  @media (max-width: 640px) {
    .whole {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
    }
    .side {
      gap: 4px;
      padding: 0 0 2px;
      position: relative;
      z-index: 1;
      overflow: visible;
      border-right: 0;
      background: var(--drawer);
    }
    .side::after {
      position: absolute;
      inset: 100% 0 auto;
      height: 16px;
      background: linear-gradient(var(--drawer), #0000);
      content: "";
      pointer-events: none;
    }
    header {
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 6px 12px 2px 4px;
    }
    header a {
      display: grid;
      flex: none;
      place-items: center;
      width: 44px;
      height: 44px;
      color: var(--ink);
    }
    h1 {
      flex: 1;
      min-width: 0;
      padding: 0;
      overflow: hidden;
      font-size: 20px;
      line-height: 1.3;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .action {
      display: block;
    }
    .away {
      visibility: hidden;
    }
    .search {
      margin: 0 12px;
    }
    nav {
      display: flex;
      gap: 0;
      padding: 0 6px;
      overflow-x: auto;
      scrollbar-width: none;
    }
    button {
      flex: none;
      gap: 6px;
      min-height: 44px;
      border-radius: 0;
      font-size: 15px;
    }
    button > :global(svg),
    .note {
      display: none;
    }
    button:focus-visible {
      outline-offset: -3px;
    }
    small {
      margin: 0;
    }
    nav:has([aria-current])::before {
      inset: auto anchor(right) 0 anchor(left);
      height: 12px;
      border-radius: 0;
      background: radial-gradient(50% 100% at 50% 100%, color-mix(in srgb, var(--acc) 55%, #0000), #0000);
    }
    .page {
      padding: 0 16px 60px;
    }
  }
</style>
