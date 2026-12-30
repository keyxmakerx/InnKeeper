<script lang="ts" module>
  import type { IconName } from "./icons";
  import type { Importance } from "./importance";
  import type { Accent } from "./theme";

  /** What one closed row shows. */
  export type PieceLine = {
    id: string;
    name: string;
    /** One line that sums it up. */
    line?: string;
    accent: Accent;
    /** People stand in a doorway. Anything else has a picture or its kind's icon. */
    person?: boolean;
    src?: string;
    kind?: { label: string; icon: IconName };
    model?: string;
    importance: Importance;
    /** Whether the story uses it. Leave out for what cannot be switched off. */
    on?: boolean;
  };
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Attachment } from "svelte/attachments";
  import ImportanceMarks from "./ImportanceMarks.svelte";
  import KindBadge from "./KindBadge.svelte";
  import ModelTag from "./ModelTag.svelte";
  import Icon from "./Icon.svelte";
  import Portrait from "./Portrait.svelte";
  import Switch from "./Switch.svelte";
  import { voiceClass } from "./theme";
  import { followUnfolding } from "./unfold";

  type Props = {
    /** Read aloud, such as "Lantern Inn". */
    label: string;
    items: readonly PieceLine[];
    /** The id of the one that is unfolded. One on the whole page. */
    open: string | undefined;
    onswitch?: (id: string, on: boolean) => void;
    /** Called once for each row, just before it comes on screen. Get its `src` then. */
    onnear?: (id: string) => void;
    /** Draws the unfolded one, usually as an `OpenPiece`. */
    opened: Snippet<[PieceLine]>;
  };

  let { label, items, open = $bindable(), onswitch, onnear, opened }: Props = $props();

  // Not state: nothing on the page depends on it.
  const told = new Set<string>();

  const near =
    (id: string): Attachment =>
    (row) => {
      if (!onnear || told.has(id)) return;
      const watch = new IntersectionObserver(
        (seen) => {
          if (!seen.some((one) => one.isIntersecting)) return;
          watch.disconnect();
          told.add(id);
          onnear(id);
        },
        // The page scrolls inside its frame, which only `scrollMargin` counts.
        { rootMargin: "600px", scrollMargin: "600px" },
      );
      watch.observe(row);
      return () => watch.disconnect();
    };

  let list: HTMLElement;
  const follow = followUnfolding(() => list);
  $effect(() => follow(items.some((item) => item.id === open) ? open : undefined));
</script>

<ul bind:this={list} aria-label={label}>
  {#each items as item (item.id)}
    {#if item.id === open}
      <li
        class={["open", voiceClass(item.accent)]}
        data-open
        tabindex="-1"
        aria-label={item.name}
        {@attach near(item.id)}
      >
        {@render opened(item)}
      </li>
    {:else}
      <li
        class={["row", voiceClass(item.accent), { off: item.on === false }]}
        {@attach near(item.id)}
      >
        <button type="button" data-row={item.id} aria-expanded="false" onclick={() => (open = item.id)}>
          {#if item.person}
            <Portrait name={item.name} src={item.src} accent={item.accent} size="small" />
          {:else}
            <span class="picture">
              {#if item.src}<img src={item.src} alt="" loading="lazy" decoding="async" />
              {:else}<Icon name={item.kind?.icon ?? "thing"} size={20} />{/if}
            </span>
          {/if}
          <span class="words">
            <span class="name">{item.name}</span>
            {#if item.line}<span class="line">{item.line}</span>{/if}
          </span>
        </button>
        <span class="marks">
          {#if item.model}<ModelTag model={item.model} who={item.name} />
          {:else if item.kind}<KindBadge {...item.kind} accent={item.accent} />{/if}
          <ImportanceMarks value={item.importance} />
        </span>
        {#if item.on !== undefined}
          <Switch
            label="Use {item.name}"
            bare
            bind:checked={() => item.on, (on) => onswitch?.(item.id, !!on)}
          />
        {/if}
      </li>
    {/if}
  {/each}
</ul>

<style>
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr));
    grid-auto-flow: dense;
    gap: 0 30px;
  }
  /* With hundreds of rows, the browser skips drawing those out of sight. They
     stay on the page, so its own search and Tab still find them. */
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    min-height: 66px;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
    content-visibility: auto;
    contain-intrinsic-size: auto 66px;
    /* It would cut off the ring around a switch at the end. */
    overflow-clip-margin: 6px;
  }
  button {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 13px;
    min-width: 0;
    min-height: 65px;
    text-align: left;
  }
  button:focus-visible {
    outline-offset: -2px;
  }
  .picture {
    display: grid;
    flex: none;
    place-items: center;
    overflow: hidden;
    width: 44px;
    height: 44px;
    border-radius: var(--r-tag);
    background: var(--soft);
    color: var(--voice);
  }
  img {
    width: 100%;
    height: 100%;
  }
  .words {
    flex: 1;
    min-width: 0;
  }
  .name,
  .line {
    display: block;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }
  .name {
    font-weight: 700;
  }
  button:hover .name {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .line {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    color: var(--mut);
    font-size: 14px;
  }
  .marks {
    display: flex;
    flex: none;
    flex-direction: column;
    align-items: flex-end;
    max-width: 45%;
  }
  .off .picture,
  .off :global(.arch) {
    opacity: 0.5;
  }
  .off .name {
    color: var(--mut);
  }
  .open {
    grid-column: 1 / -1;
    margin: 10px 0 18px;
    scroll-margin-top: 10px;
    border-radius: var(--r-big);
    outline: 0;
    background: linear-gradient(color-mix(in srgb, var(--voice) 17%, var(--panel)), var(--panel) 170px);
    box-shadow: var(--low);
    animation: come var(--calm) var(--ease);
  }
  @media (max-width: 640px) {
    .open {
      margin-inline: -16px;
      border-radius: 0;
    }
  }
</style>
