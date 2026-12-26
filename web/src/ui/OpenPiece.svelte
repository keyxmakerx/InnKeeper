<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "./Button.svelte";
  import Icon from "./Icon.svelte";
  import KindBadge from "./KindBadge.svelte";
  import type { PieceLine } from "./PieceList.svelte";
  import Portrait from "./Portrait.svelte";
  import SavedNote from "./SavedNote.svelte";

  type Props = {
    item: PieceLine;
    /** A change that the server has not got yet. */
    waiting?: boolean;
    onname: (name: string) => void;
    online: (line: string) => void;
    /** Who may be told that line. */
    linereaders?: string;
    /** Folds it away again. Without it, this stands on a page of its own, which shows
        the picture and has a way back. */
    ondone?: () => void;
    /** Beside the name, for an `UndoButton`. */
    undo?: Snippet;
    /** What it says: the sections. */
    children: Snippet;
    /** How it is used: model, importance, words, links. */
    side: Snippet;
  };

  let {
    item,
    waiting,
    onname,
    online,
    linereaders,
    ondone,
    undo,
    children,
    side,
  }: Props = $props();
  const id = $props.id();
</script>

<!-- One thing, unfolded where it stands. It saves by itself. -->
<div class={["piece", { alone: !ondone }]}>
  <div class="top">
    {#if !ondone}<!-- The page shows it. -->
    {:else if item.person}
      <Portrait name={item.name} src={item.src} accent={item.accent} size="large" />
    {:else}
      <span class="picture">
        {#if item.src}<img src={item.src} alt="" />
        {:else}<Icon name={item.kind?.icon ?? "thing"} size={32} />{/if}
      </span>
    {/if}
    <div class="names">
      {#if !ondone}<span class="says" aria-hidden="true">Name</span>{/if}
      <input
        autocomplete="off"
        class="name"
        aria-label="Name"
        value={item.name}
        oninput={(event) => onname(event.currentTarget.value)}
      />
      {#if !ondone}<span class="says" aria-hidden="true">In one line</span>{/if}
      <input
        autocomplete="off"
        class="line"
        aria-label="In one line"
        placeholder="Say what it is in one line"
        value={item.line ?? ""}
        oninput={(event) => online(event.currentTarget.value)}
        aria-describedby={linereaders && `${id}-readers`}
      />
      {#if linereaders}<p class="readers" id="{id}-readers">{linereaders}</p>{/if}
      <div class="notes">
        {#if item.kind}<KindBadge {...item.kind} accent={item.accent} />{/if}
        <SavedNote {waiting} />
        {@render undo?.()}
      </div>
    </div>
    {#if ondone}<Button look="main" onclick={ondone}>Done</Button>{/if}
  </div>
  <div class="body">
    <div>{@render children()}</div>
    <div class="side">{@render side()}</div>
  </div>
</div>

<style>
  .piece {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    padding: 18px 22px 24px;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 18px;
  }
  .picture {
    display: grid;
    flex: none;
    place-items: center;
    overflow: hidden;
    width: 84px;
    height: 84px;
    border-radius: var(--r);
    background: var(--soft);
    color: var(--voice);
  }
  img {
    width: 100%;
    height: 100%;
  }
  .names {
    flex: 1;
    min-width: 0;
  }
  input {
    display: block;
    width: 100%;
    padding: 0;
    border: 0;
    border-bottom: 1.5px solid transparent;
    background: none;
    text-overflow: ellipsis;
  }
  input:hover {
    border-color: var(--edge);
  }
  input:focus-visible {
    border-color: var(--acc);
    border-radius: var(--r-tag);
  }
  .name {
    font: 700 31px/1.15 var(--head);
  }
  .line {
    margin-top: 2px;
    color: var(--mut);
  }
  /* On a page of its own the name stands large above already. */
  .alone {
    padding: 0;
  }
  .says {
    display: block;
    font: 600 var(--label-size) / 1.3 var(--ui);
  }
  .alone input {
    min-height: 40px;
    margin-bottom: 8px;
    border-color: var(--edge);
    color: var(--ink);
    font: 400 16px/1.4 var(--ui);
  }
  .readers {
    margin: 2px 0 0;
    color: var(--mut);
    font-size: 13px;
  }
  .notes {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 14px;
    margin-top: 2px;
  }
  .body {
    display: grid;
    grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
    gap: 26px 38px;
  }
  .side {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 24px;
  }
  @media (max-width: 1000px) {
    .body {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @media (max-width: 640px) {
    .piece {
      padding: 14px 16px 22px;
    }
    .alone {
      padding: 0;
    }
    .top {
      align-items: flex-start;
      gap: 12px;
    }
    .picture {
      width: 60px;
      height: 60px;
    }
    .name {
      font-size: 24px;
    }
  }
</style>
