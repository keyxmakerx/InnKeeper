<script lang="ts">
  import { type Snippet, untrack } from "svelte";
  import Button from "./Button.svelte";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  import type { IconName } from "./icons";
  import MapTools from "./MapTools.svelte";

  type New = "place" | "room" | "part" | "stairs" | "floor";
  type Use = "shape" | "thing" | "colour" | "picture" | "rub";
  type Props = {
    /** What fits this map, and in this order. */
    offers: readonly (New | Use)[];
    /** What is in use now. */
    using?: Use | undefined;
    /** Shapes, colours and rubbing out begin to paint. Things and pictures open a choice. */
    onuse: (what: Use) => void;
    /** Puts it there at once, where it fits. `count` for several rooms. */
    onadd: (what: New, count: number) => void;
    onundo?: (() => void) | undefined;
    ondone: () => void;
    /** Asks the assistant. Leave out where there is none. */
    onsay?: (words: string) => void;
    /** Who gets the words, in a sentence. */
    goes?: string | undefined;
    /** It is thinking. */
    asking?: boolean | undefined;
    /** What it could be asked, to tap. */
    ideas?: readonly string[];
    /** Begins with the line to write in, and with these words in it. */
    saying?: boolean | string | undefined;
    /** What belongs to the one in use, such as the `MapBrush`. It takes the place of the line below. */
    children?: Snippet | undefined;
  };
  let { offers, using, onuse, onadd, onundo, ondone, onsay, goes, asking = false, ideas = [], saying = false, children }: Props = $props();
  let part = $state<"room" | "say" | undefined>(untrack(() => (saying === undefined || saying === false ? undefined : "say")));
  let words = $state(untrack(() => (typeof saying === "string" ? saying : "")));
  let field = $state<HTMLInputElement>();

  const all: Record<New | Use, { icon: IconName; label: string }> = {
    place: { icon: "place", label: "Place" },
    shape: { icon: "edit", label: "Shape" },
    thing: { icon: "house", label: "Thing" },
    colour: { icon: "palette", label: "Colour" },
    picture: { icon: "picture", label: "Picture" },
    rub: { icon: "rubber", label: "Rub out" },
    room: { icon: "grid", label: "Room" },
    part: { icon: "box", label: "Platform" },
    stairs: { icon: "stairs", label: "Stairs" },
    floor: { icon: "up", label: "Floor" },
  };
  const isNew = (what: New | Use): what is New => ["place", "room", "part", "stairs", "floor"].includes(what);
  function put(what: New, count = 1) {
    part = undefined;
    onadd(what, count);
  }
  function use(what: New | Use) {
    if (what === "room") part = part === "room" ? undefined : "room";
    else if (isNew(what)) put(what);
    else {
      part = undefined;
      onuse(what);
    }
  }
  const tools = $derived(
    offers.map((what) => ({
      ...all[what],
      ...(what === "room" ? { open: part === "room" } : ["shape", "colour", "rub"].includes(what) || using === what ? { on: using === what } : {}),
      go: () => use(what),
    })),
  );
  function shut() {
    part = undefined;
  }
  function say(what: string) {
    if (!what.trim()) return;
    onsay?.(what.trim());
    words = "";
    part = undefined;
  }
  $effect(() => {
    if (part === "say") field?.focus();
  });
</script>

<!-- While a map is being changed: what can be drawn or put there, and one line to ask for it in words. -->
<div class="bar">
  <MapTools label="What to draw with" {tools} />
  {#if children}{@render children()}
  {:else if part === "say"}
    <form onsubmit={(event) => { event.preventDefault(); say(words); }}>
      <input autocomplete="off" bind:this={field} bind:value={words} aria-label="Say what to change" placeholder="Say what to change" enterkeyhint="send" />
      <IconButton icon="send" label="Send" disabled={!words.trim()} onclick={() => say(words)} />
      <IconButton icon="close" label="Close" onclick={shut} />
    </form>
    {#if goes}<p class="goes">{goes}</p>{/if}
    {#if ideas.length}<div class="ideas">{#each ideas as idea (idea)}<button type="button" onclick={() => say(idea)}>{idea}</button>{/each}</div>{/if}
  {:else}
    {#if part === "room"}
      <div class="head"><p>How many rooms?</p><IconButton icon="close" label="Close" onclick={shut} /></div>
      <div class="row">
        {#each [1, 2, 3, 4, 6] as count (count)}<button type="button" class="big" aria-label="{count} {count === 1 ? 'room' : 'rooms'}" onclick={() => put("room", count)}>{count}</button>{/each}
      </div>
    {/if}
    <div class="end">
      <IconButton icon="undo" label="Undo" disabled={!onundo} onclick={() => onundo?.()} />
      {#if onsay}<button type="button" class="say" disabled={asking} onclick={() => (part = "say")}><Icon name="lamp" size={20} /><span>{asking ? "Keeper is drawing it…" : "Say what to change"}</span></button>{/if}
      <Button look="main" onclick={ondone}>Done</Button>
    </div>
  {/if}
</div>

<style>
  .bar {
    position: relative;
    display: grid;
    gap: 10px;
    width: min(100%, 540px);
    margin: 0 auto;
  }
  .goes {
    color: var(--mut);
    font-size: 14px;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-height: 44px;
  }
  .head p {
    font-weight: 600;
    line-height: 1.3;
  }
  .row {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(54px, 1fr));
    gap: 8px;
    animation: unfold 0.25s ease;
  }
  @keyframes unfold {
    from {
      opacity: 0;
      translate: 0 10px;
    }
  }
  .big {
    min-height: 60px;
    border-radius: var(--r);
    background: var(--soft);
    font: 700 24px/1 var(--head);
    transition: background-color 0.2s ease;
  }
  .big:hover {
    background: color-mix(in srgb, var(--soft) 80%, var(--ink) 12%);
  }
  .say,
  form {
    display: flex;
    align-items: center;
    gap: 9px;
    min-height: 46px;
    border-radius: var(--r-big);
    background: var(--soft);
  }
  .say {
    flex: 1;
    min-width: 0;
    padding: 0 14px;
    color: var(--mut);
    line-height: 1.2;
    text-align: left;
  }
  .say:hover {
    color: var(--ink);
  }
  form {
    padding: 0 4px 0 16px;
  }
  form:focus-within {
    outline: 2px solid var(--acc);
  }
  input {
    flex: 1;
    min-width: 0;
    border: 0;
    background: none;
    color: var(--ink);
    font-size: 17px;
    outline: 0;
  }
  .ideas {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .ideas button {
    min-height: 44px;
    padding: 4px 14px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r);
    font-weight: 600;
    text-align: left;
  }
  .ideas button:hover {
    background: var(--soft);
  }
  .end {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  @media (prefers-reduced-motion: reduce) {
    .row {
      animation: none;
    }
  }
</style>
