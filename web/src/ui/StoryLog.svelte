<script lang="ts" generics="Item">
  import { onMount, type Snippet, tick, untrack } from "svelte";
  import Icon from "./Icon.svelte";

  type Props = {
    /** Oldest first. For another story or branch, wrap this in a `{#key}`. */
    items: readonly Item[];
    key: (item: Item) => string;
    /** Goes there, once for each object it is given. */
    at?: { key: string };
    row: Snippet<[Item, number]>;
    /** Above the oldest, such as what is kept as memory. */
    top?: Snippet;
    /** Below the newest, such as ideas for what to do. */
    end?: Snippet;
  };

  let { items, key, at, row, top, end }: Props = $props();

  // Only this many are on the page, however long the story is.
  const STEP = 30;
  const MOST = 120;
  /** How near an edge, in pixels, more is brought in. */
  const NEAR = 900;

  let box: HTMLElement;
  let inside: HTMLElement;
  let column: HTMLElement;
  let from = $state(untrack(() => Math.max(0, items.length - STEP)));
  let to = $state(untrack(() => items.length));
  /** At the newest, and staying there while it grows. */
  let pinned = $state(true);
  /** Only its first text is there: one begins to read that at its top. */
  let opening = $state(untrack(() => items.length === 1));
  let seen = untrack(() => items.length);
  /** It was at the end once, or where it opened. */
  let begun = false;
  let moving = false;
  /** What `at` led to last. */
  let found = $state<string>();
  /** For a moment, so that it is seen at once. */
  let lit = $state(false);
  const LIT_MS = 2000;
  let unlight: ReturnType<typeof setTimeout> | undefined;

  const shown = $derived(items.slice(from, to));

  // New messages are shown at once at the end. Someone reading further up is
  // left where they are.
  $effect(() => {
    const now = items.length;
    untrack(() => {
      const before = seen;
      seen = now;
      // The story is read again after each save. Somebody may just be starting to go up.
      if (now === before && (opening || begun)) return;
      begun = true;
      if (pinned || opening || from >= now) newest();
      else if (to > now) to = now;
      else if (to === before && to - from < MOST) to = now;
    });
  });

  $effect(() => {
    const wanted = at;
    if (wanted) untrack(() => void goTo(wanted.key));
  });

  async function goTo(wanted: string) {
    const index = items.findIndex((item) => key(item) === wanted);
    if (index < 0) return;
    opening = false;
    pinned = false;
    moving = true;
    from = Math.max(0, index - STEP);
    to = Math.min(items.length, index + STEP);
    // Taken away first, so that it shows again for the same one.
    lit = false;
    await tick();
    found = wanted;
    lit = true;
    clearTimeout(unlight);
    unlight = setTimeout(() => (lit = false), LIT_MS);
    await tick();
    const target = inside.querySelectorAll<HTMLElement>(":scope > li")[index - from];
    // Below the way back, which floats over the upper edge.
    if (target) {
      box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top - 70;
      // For the keyboard and for whoever has the page read aloud.
      target.focus({ preventScroll: true });
    }
    moving = false;
  }

  /** Where the page was when it last moved. */
  let last = 0;
  /** How high it was when that was last seen to. */
  let high = 0;

  /** Until when what comes below the newest is followed too. Otherwise a note that comes by
   * itself would push away what somebody reads. */
  let led = 0;
  const LED_MS = 1000;
  /** Still at the end, for whoever has pressed something. */
  const CLOSE = 120;

  /** Call it as somebody presses what shows below the newest. It goes along with that, unless
   * they have gone up to read. */
  export function follow() {
    const below = box.scrollHeight - box.scrollTop - box.clientHeight;
    if (to < items.length || (below > CLOSE && (!pinned || opening))) return;
    opening = false;
    pinned = true;
    led = performance.now() + LED_MS;
  }

  /** Goes to the end and stays there, such as after writing something. */
  export function newest() {
    led = performance.now() + LED_MS;
    opening = false;
    pinned = true;
    // The page can get much shorter here, which is nobody going up.
    last = 0;
    to = items.length;
    from = Math.max(0, items.length - STEP);
    tick().then(() => (box.scrollTop = box.scrollHeight));
  }

  /** Changes what is on the page without moving what is being read. */
  async function move(nextFrom: number, nextTo: number) {
    if (moving) return;
    moving = true;
    const edge = box.getBoundingClientRect().top;
    const rows = [...inside.querySelectorAll<HTMLElement>(":scope > li")];
    const held = rows.find((one) => one.getBoundingClientRect().bottom > edge);
    const was = held?.getBoundingClientRect().top ?? 0;
    from = nextFrom;
    to = nextTo;
    await tick();
    if (held?.isConnected) box.scrollTop += held.getBoundingClientRect().top - was;
    moving = false;
  }

  function look() {
    if (!box) return; // A last call can come when the page is gone already.
    const below = box.scrollHeight - box.scrollTop - box.clientHeight;
    // A picture that has just arrived makes the page longer below, and a phone's keyboard makes
    // the box lower, which can move it too. Only going up leaves the end.
    const stays = below < 40 || (pinned && (box.scrollTop >= last || box.clientHeight !== high));
    pinned = stays && to >= items.length;
    last = box.scrollTop;
    // What has the focus is never taken away.
    const most = inside.contains(document.activeElement) ? Infinity : MOST;
    if (box.scrollTop < NEAR && from > 0) {
      const next = Math.max(0, from - STEP);
      move(next, Math.min(to, next + most));
    } else if (below < NEAR && to < items.length) {
      const next = Math.min(items.length, to + STEP);
      move(Math.max(from, next - most), next);
    }
  }

  onMount(() => {
    // A reply that is being written makes the page longer all the time.
    const watcher = new ResizeObserver((changes) => {
      high = box.clientHeight;
      if (!pinned || opening) return;
      if (performance.now() > led && changes.every(({ target }) => target === column)) return;
      box.scrollTop = box.scrollHeight;
      // In a higher box this is less far down than before, and that is nobody going up.
      last = box.scrollTop;
    });
    watcher.observe(inside);
    watcher.observe(column);
    // What stands below it can grow too, and then less of it is left.
    watcher.observe(box);
    return () => {
      watcher.disconnect();
      clearTimeout(unlight);
    };
  });
</script>

<!-- Scrolls by keyboard too, so it takes the focus. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="log" role="region" aria-label="The story" tabindex="0" bind:this={box} onscroll={look}>
  <div class="column" bind:this={column}>
    {#if from === 0}{@render top?.()}{/if}
    <ol bind:this={inside}>
      {#each shown as item, index (key(item))}
        <li
          class={{ lit: lit && key(item) === found }}
          tabindex={key(item) === found ? -1 : undefined}
          aria-setsize={items.length}
          aria-posinset={from + index + 1}
        >
          {@render row(item, from + index)}
        </li>
      {/each}
    </ol>
    {#if to >= items.length}{@render end?.()}{/if}
  </div>
</div>
{#if !pinned && !opening}
  <div class="jump">
    <button type="button" onclick={newest}><Icon name="down" size={15} />Newest</button>
  </div>
{/if}

<style>
  .log {
    flex: 1;
    min-height: 0;
    padding: 44px 22px 10px;
    overflow-y: auto;
    /* `move` keeps the place itself, the same in every browser. */
    overflow-anchor: none;
    scrollbar-color: var(--edge) transparent;
    scrollbar-width: thin;
  }
  .log:focus-visible {
    outline-offset: -3px;
  }
  .column {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--told-gap);
    max-width: 660px;
    margin: 0 auto;
  }
  ol {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--told-gap);
  }
  .lit {
    border-radius: var(--r);
    box-shadow: 0 0 0 8px transparent;
    animation: found 2s ease-in;
  }
  @media (prefers-reduced-motion: reduce) {
    .lit {
      background: var(--soft);
      box-shadow: 0 0 0 8px var(--soft);
    }
  }
  @keyframes found {
    from,
    40% {
      background: var(--soft);
      box-shadow: 0 0 0 8px var(--soft);
    }
  }
  /* Has a strip of its own, so that it never lies on the words. */
  .jump {
    display: flex;
    flex: none;
    justify-content: flex-end;
    padding: 2px 16px;
  }
  .jump button {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 36px;
    padding: 0 14px 0 10px;
    border-radius: var(--r-pill);
    background: var(--knob);
    color: var(--onknob);
    animation: come 0.3s var(--ease);
    font-size: 14px;
    font-weight: 600;
  }
  .jump button:hover {
    background: var(--knob-over);
  }
  @media (max-width: 640px) {
    .log {
      padding: 16px 18px 8px;
    }
    .jump button {
      height: 40px;
    }
  }
</style>
