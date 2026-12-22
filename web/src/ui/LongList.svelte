<script lang="ts" generics="Item">
  import { onMount, type Snippet } from "svelte";

  type Props = {
    /** Read aloud, such as "Characters". */
    label: string;
    items: readonly Item[];
    key: (item: Item) => string;
    /** Every row is this tall, in pixels, the space below it included. */
    rowHeight: number;
    /** The narrowest a column may be, in pixels. Leave out for one column. */
    columnWidth?: number;
    row: Snippet<[Item, number]>;
  };

  let { label, items, key, rowHeight, columnWidth, row }: Props = $props();

  // Drawn beyond each edge, so that Tab always has somewhere to go.
  const SPARE = 4;

  let list: HTMLElement;
  let width = $state(0);
  let first = $state(0);
  let last = $state(20);
  /** What has focus stays on the page however far it is scrolled away. */
  let held = $state<string>();

  const columns = $derived(columnWidth ? Math.max(1, Math.floor(width / columnWidth)) : 1);
  const lines = $derived(Math.ceil(items.length / columns));
  const drawn = $derived.by(() => {
    const from = Math.max(0, first - SPARE) * columns;
    const to = Math.min(items.length, (last + SPARE + 1) * columns);
    const some = items.slice(from, to).map((item, index) => ({ item, at: from + index }));
    if (held !== undefined) {
      const at = items.findIndex((item) => key(item) === held);
      if (at >= 0 && at < from) some.unshift({ item: items[at]!, at });
      else if (at >= to) some.push({ item: items[at]!, at });
    }
    return some;
  });

  function measure() {
    const box = list.getBoundingClientRect();
    width = box.width;
    first = Math.max(0, Math.floor(-box.top / rowHeight));
    last = Math.max(first, Math.ceil((innerHeight - box.top) / rowHeight));
  }

  onMount(() => {
    const watcher = new ResizeObserver(measure);
    watcher.observe(list);
    // Capture hears the scrolling of whichever box around the list scrolls.
    addEventListener("scroll", measure, { capture: true, passive: true });
    addEventListener("resize", measure);
    return () => {
      watcher.disconnect();
      removeEventListener("scroll", measure, { capture: true });
      removeEventListener("resize", measure);
    };
  });
</script>

<ul
  bind:this={list}
  aria-label={label}
  style:height="{lines * rowHeight}px"
  onfocusin={(event) => {
    held = (event.target as Element).closest<HTMLElement>("[data-key]")?.dataset.key;
  }}
  onfocusout={() => (held = undefined)}
>
  {#each drawn as { item, at } (key(item))}
    <li
      data-key={key(item)}
      aria-setsize={items.length}
      aria-posinset={at + 1}
      style:top="{Math.floor(at / columns) * rowHeight}px"
      style:left="{((at % columns) * 100) / columns}%"
      style:width="{100 / columns}%"
      style:height="{rowHeight}px"
    >
      {@render row(item, at)}
    </li>
  {/each}
</ul>

<style>
  ul {
    position: relative;
  }
  li {
    position: absolute;
    overflow: clip;
    overflow-clip-margin: 6px;
  }
</style>
