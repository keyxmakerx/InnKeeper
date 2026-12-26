<script lang="ts">
  import { untrack } from "svelte";
  import Button from "./Button.svelte";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  import type { IconName } from "./icons";

  type New = "place" | "room" | "part" | "stairs" | "floor";
  type Props = {
    /** What fits this map: ground outdoors, floors in a building. In this order. */
    offers: readonly (New | "paint" | "thing")[];
    /** Begins to paint: things, ground or colour. */
    onpaint: () => void;
    /** Opens the choice of things and signs. */
    onthing: () => void;
    /** Puts it there at once, where it fits. `count` for several rooms. */
    onadd: (what: New, count: number) => void;
    onundo?: () => void;
    ondone: () => void;
    /** Asks the assistant. Leave out where there is none. */
    onsay?: (words: string) => void;
    /** Opens the assistant, whose own button this bar covers. */
    onask?: () => void;
    /** Who gets the words, in a sentence. */
    goes?: string;
    /** It is thinking. */
    asking?: boolean;
    /** What it could be asked, to tap. */
    ideas?: readonly string[];
    /** Begins with the line to write in, and with these words in it. */
    saying?: boolean | string;
  };
  let { offers, onpaint, onthing, onadd, onundo, ondone, onsay, onask, goes, asking = false, ideas = [], saying = false }: Props = $props();
  let part = $state<"add" | "room" | "say" | undefined>(untrack(() => (saying === undefined || saying === false ? undefined : "say")));
  let words = $state(untrack(() => (typeof saying === "string" ? saying : "")));
  let field = $state<HTMLInputElement>();

  type Entry = { icon: IconName; label: string; go: () => void };
  const put = (what: New, count = 1) => {
    part = undefined;
    onadd(what, count);
  };
  const all: Record<New | "paint" | "thing", Entry> = {
    place: { icon: "place", label: "Place", go: () => put("place") },
    paint: { icon: "picture", label: "Paint", go: () => onpaint() },
    thing: {
      icon: "house",
      label: "Thing",
      go: () => {
        part = undefined;
        onthing();
      },
    },
    room: { icon: "grid", label: "Room", go: () => (part = "room") },
    part: { icon: "box", label: "Platform", go: () => put("part") },
    stairs: { icon: "stairs", label: "Stairs", go: () => put("stairs") },
    floor: { icon: "up", label: "Floor", go: () => put("floor") },
  };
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

<!-- While a map is being changed. One button for everything new, and one line to ask for it in words. -->
<div class="bar">
  {#if part === "say"}
    <form onsubmit={(event) => { event.preventDefault(); say(words); }}>
      <input autocomplete="off" bind:this={field} bind:value={words} aria-label="Say what to change" placeholder="Say what to change" enterkeyhint="send" />
      <IconButton icon="send" label="Send" disabled={!words.trim()} onclick={() => say(words)} />
      <IconButton icon="close" label="Close" onclick={shut} />
    </form>
    {#if goes}<p class="goes">{goes}</p>{/if}
    {#if ideas.length}<div class="ideas">{#each ideas as idea (idea)}<button type="button" onclick={() => say(idea)}>{idea}</button>{/each}</div>{/if}
  {:else}
    {#if part}
      <div class="head"><p>{part === "room" ? "How many rooms?" : "What is new?"}</p><IconButton icon="close" label="Close" onclick={shut} /></div>
      <div class="row">
        {#if part === "room"}
          {#each [1, 2, 3, 4, 6] as count (count)}<button type="button" class="big count" aria-label="{count} {count === 1 ? 'room' : 'rooms'}" onclick={() => put("room", count)}>{count}</button>{/each}
        {:else}
          {#each offers.map((one) => all[one]) as { icon, label, go } (label)}<button type="button" class="big" onclick={go}><Icon name={icon} size={24} />{label}</button>{/each}
        {/if}
      </div>
    {:else if onsay || onask}
      <div class="words">
        {#if onsay}<button type="button" class="say" disabled={asking} onclick={() => (part = "say")}><Icon name="edit" size={20} /><span>{asking ? "Keeper is drawing it…" : "Say what to change"}</span></button>{/if}
        {#if onask}<IconButton icon="lamp" label="Ask Keeper" onclick={onask} />{/if}
      </div>
    {/if}
    <div class="end">
      <Button icon="undo" disabled={!onundo} onclick={() => onundo?.()}>Undo</Button>
      <Button icon="add" look="main" aria-expanded={!!part} onclick={() => (part = part ? undefined : "add")}>Add</Button>
      <Button icon="done" onclick={ondone}>Done</Button>
    </div>
  {/if}
</div>

<style>
  .bar {
    display: grid;
    gap: 10px;
    width: min(100%, 540px);
    margin: 0 auto;
    padding: 12px;
    border-radius: var(--r-big);
    background: var(--panel);
    box-shadow: 0 3px 24px #0004;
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
    grid-template-columns: repeat(auto-fit, minmax(72px, 1fr));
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
    display: grid;
    justify-items: center;
    align-content: center;
    gap: 5px;
    min-height: 70px;
    border-radius: var(--r);
    background: var(--soft);
    font-weight: 600;
    line-height: 1.15;
    transition: background-color 0.2s ease;
  }
  .count {
    font: 600 26px/1 var(--head);
  }
  .big:hover {
    background: color-mix(in srgb, var(--soft) 80%, var(--ink) 12%);
  }
  .words {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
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
    padding: 0 16px;
    color: var(--mut);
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
    justify-content: space-between;
    gap: 8px;
  }
  @media (max-width: 640px) {
    .bar {
      border-radius: var(--r-big) var(--r-big) 0 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .row {
      animation: none;
    }
  }
</style>
