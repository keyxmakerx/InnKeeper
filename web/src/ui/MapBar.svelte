<script lang="ts">
  import { untrack } from "svelte";
  import Button from "./Button.svelte";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  import type { IconName } from "./icons";
  import type { Scenery } from "./map";

  type New = "place" | "room" | "part" | "stairs" | "floor" | Scenery["kind"];
  type Props = {
    /** A building. It has rooms and floors where land has ground and things. */
    indoors?: boolean;
    /** Begins to paint: things, ground or colour. */
    onpaint: () => void;
    /** Puts it there at once, where it fits. `count` for several rooms. */
    onadd: (what: New, count: number) => void;
    onundo?: () => void;
    ondone: () => void;
    /** Asks the assistant. Leave out where there is none. */
    onsay?: (words: string) => void;
    /** It is thinking. */
    asking?: boolean;
    /** What it could be asked, to tap. */
    ideas?: readonly string[];
    /** Begins with the line to write in. */
    saying?: boolean;
  };
  let { indoors = false, onpaint, onadd, onundo, ondone, onsay, asking = false, ideas = [], saying = false }: Props = $props();
  let part = $state<"add" | "thing" | "room" | "say" | undefined>(untrack(() => (saying ? "say" : undefined)));
  let words = $state("");
  let field = $state<HTMLInputElement>();

  type Entry = { icon: IconName; label: string; go: () => void };
  const put = (what: New, count = 1) => {
    part = undefined;
    onadd(what, count);
  };
  const entries = $derived<Entry[]>(
    indoors
      ? [
          { icon: "grid", label: "Room", go: () => (part = "room") },
          { icon: "box", label: "Platform", go: () => put("part") },
          { icon: "stairs", label: "Stairs", go: () => put("stairs") },
          { icon: "up", label: "Floor", go: () => put("floor") },
        ]
      : [
          { icon: "place", label: "Place", go: () => put("place") },
          { icon: "picture", label: "Paint", go: onpaint },
          { icon: "house", label: "Thing", go: () => (part = "thing") },
        ],
  );
  const things: { icon: IconName; label: string; kind: Scenery["kind"] }[] = [
    { icon: "house", label: "House", kind: "house" },
    { icon: "leaf", label: "Trees", kind: "trees" },
    { icon: "hill", label: "Hill", kind: "hill" },
    { icon: "flame", label: "Fire", kind: "fire" },
    { icon: "hourglass", label: "Well", kind: "well" },
    { icon: "water", label: "Boat", kind: "boat" },
    { icon: "idea", label: "Lamp", kind: "lamp" },
  ];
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
      <input bind:this={field} bind:value={words} aria-label="Say what to change" placeholder="Say what to change" enterkeyhint="send" />
      <IconButton icon="send" label="Ask Keeper" disabled={!words.trim()} onclick={() => say(words)} />
      <IconButton icon="close" label="Close" onclick={shut} />
    </form>
    {#if ideas.length}<div class="ideas">{#each ideas as idea (idea)}<button type="button" onclick={() => say(idea)}>{idea}</button>{/each}</div>{/if}
  {:else}
    {#if part}
      <div class="head"><p>{part === "room" ? "How many rooms?" : "What is new?"}</p><IconButton icon="close" label="Close" onclick={shut} /></div>
      <div class="row">
        {#if part === "room"}
          {#each [1, 2, 3, 4, 6] as count (count)}<button type="button" class="big count" aria-label="{count} {count === 1 ? 'room' : 'rooms'}" onclick={() => put("room", count)}>{count}</button>{/each}
        {:else if part === "thing"}
          {#each things as { icon, label, kind } (kind)}<button type="button" class="big" onclick={() => put(kind)}><Icon name={icon} size={24} />{label}</button>{/each}
        {:else}
          {#each entries as { icon, label, go } (label)}<button type="button" class="big" onclick={go}><Icon name={icon} size={24} />{label}</button>{/each}
        {/if}
      </div>
    {:else if onsay}
      <button type="button" class="say" disabled={asking} onclick={() => (part = "say")}><Icon name="lamp" size={20} /><span>{asking ? "Keeper is drawing it…" : "Say what to change"}</span></button>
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
    border-radius: 18px;
    background: var(--panel);
    box-shadow: 0 3px 24px #0004;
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
    border-radius: 14px;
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
  .say,
  form {
    display: flex;
    align-items: center;
    gap: 9px;
    min-height: 46px;
    border-radius: 23px;
    background: var(--soft);
  }
  .say {
    width: 100%;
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
    border-radius: 14px;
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
      border-radius: 20px 20px 0 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .row {
      animation: none;
    }
  }
</style>
