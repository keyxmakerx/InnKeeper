<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "./Button.svelte";
  import type { Speaker } from "./cast";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  import ModelTag from "./ModelTag.svelte";
  import PlayedBy from "./PlayedBy.svelte";
  import Portrait from "./Portrait.svelte";
  import Speech from "./Speech.svelte";
  import { voiceClass } from "./theme";

  type Props = {
    /** Leave out for what the person wrote. */
    who?: Speaker;
    /** What the person is called, when `who` is left out. */
    name?: string;
    text: string;
    /** Out of character. Says who else reads it, such as "the narrator reads it too". `who` is then `outside`. */
    aside?: { readers: string; onshare?: () => void };
    /** Marked as worth remembering, and why, such as "Worth remembering: a promise". */
    mark?: string;
    /** What happened here, such as an event that started. */
    event?: string;
    /** No AI is told about it any more. */
    hidden?: boolean;
    /** Belongs to this moment. The address is made from the decrypted picture. */
    picture?: { src: string; alt: string; onopen?: () => void };
    /** Still arriving. */
    writing?: boolean;
    /** Given while more of it is there than is shown. */
    onall?: () => void;
    /** Its buttons are shown: for the newest message, and for one tapped. */
    active?: boolean;
    onpick?: () => void;
    onmodel?: () => void;
    /** Other answers to the same moment. `at` counts from 1. */
    versions?: { at: number; count: number };
    onversion?: (at: number) => void;
    /** Given only when it may be edited. */
    onedit?: (text: string) => void;
    oncopy?: (address: string) => void;
    /** More buttons, such as write again and branch. */
    tools?: Snippet;
  };

  let {
    who,
    name = "You",
    text,
    aside,
    mark,
    event,
    hidden = false,
    picture,
    writing = false,
    onall,
    active = false,
    onpick,
    onmodel,
    versions,
    onversion,
    onedit,
    oncopy,
    tools,
  }: Props = $props();

  const id = $props.id();
  const called = $derived(who?.name ?? name);
  let draft = $state<string>();
  let editor = $state<HTMLTextAreaElement>();

  $effect(() => editor?.focus());

  function save() {
    if (draft !== undefined && draft !== text) onedit?.(draft);
    draft = undefined;
  }

  function tapped({ target }: MouseEvent) {
    // What has a use of its own, such as a picture or "Show all".
    if (target instanceof Element && target.closest("button, textarea")) return;
    // Selecting words to copy is not a tap.
    if (!active && getSelection()?.isCollapsed !== false) onpick?.();
  }
</script>

<!-- Tapping anywhere is a shortcut for the button that Tab finds below. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<article
  class={{
    aside,
    hidden,
    narrator: who?.narrator,
    you: !who,
    [voiceClass(who?.accent ?? "gray")]: who && !who.narrator,
  }}
  style:--said={who && !who.accent ? "var(--acc)" : undefined}
  aria-labelledby="{id}-name"
  aria-busy={writing}
  onclick={tapped}
>
  {#if mark}<p class="event"><Icon name="pin" size={15} />{mark}</p>{/if}
  {#if hidden}<p class="event out"><Icon name="hide" size={15} />Hidden. No AI is told about it.</p>{/if}
  {#if event}<p class="event"><Icon name="bell" size={15} />{event}</p>{/if}
  {#if who && !who.narrator && !aside}
    <div class="side"><Portrait name={called} src={who.src} accent={who.accent} size="full" /></div>
  {/if}
  <div class="said">
    <div class={["top", { unseen: !who && !aside }]}>
      <h2 id="{id}-name">{called}</h2>
      {#if aside}<span class="note">{who ? "" : "Out of character, "}{aside.readers}</span>{/if}
      {#if who?.model}<ModelTag model={who.model} who={called} onclick={onmodel} />{/if}
      {#if who?.player}<PlayedBy player={who.player} />{/if}
    </div>

    {#if draft !== undefined}
      <textarea
        autocomplete="off"
        bind:this={editor}
        aria-label="Edit this message"
        bind:value={draft}
        onkeydown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            draft = undefined;
          }
        }}
      ></textarea>
      <div class="save">
        <Button small onclick={() => (draft = undefined)}>Cancel</Button>
        <Button small look="main" onclick={save}>Save</Button>
      </div>
    {:else}
      <Speech {text} {oncopy} arriving={writing} />
      {#if picture?.onopen}
        <button type="button" class="picture" aria-label="Picture: {picture.alt}" onclick={picture.onopen}><img src={picture.src} alt="" loading="lazy" decoding="async" /></button>
      {:else if picture}<img class="picture" src={picture.src} alt={picture.alt} loading="lazy" decoding="async" />{/if}
      {#if writing}
        <div class="row">
          <p class="writing">{text ? "Still writing…" : "Thinking…"}</p>
          {#if onall}<button type="button" class="share" onclick={onall}>Show all</button>{/if}
        </div>
      {/if}
      {#if aside?.onshare}
        <button type="button" class="share" onclick={aside.onshare}>Let everyone read it</button>
      {/if}
    {/if}
  </div>
  {#if draft === undefined}
    {#if !writing && active && (tools || onedit || (versions && versions.count > 1))}
      <div class="tools">
        {#if versions && versions.count > 1}
          <IconButton
            icon="back"
            label="Earlier version"
            disabled={versions.at <= 1}
            onclick={() => onversion?.(versions.at - 1)}
          />
          <span class="at" aria-live="polite">{versions.at} of {versions.count}</span>
          <IconButton
            icon="next"
            label="Later version"
            disabled={versions.at >= versions.count}
            onclick={() => onversion?.(versions.at + 1)}
          />
        {/if}
        <!-- First, away from whatever deletes. -->
        {#if onedit}<IconButton icon="edit" label="Edit" onclick={() => (draft = text)} />{/if}
        {@render tools?.()}
      </div>
    {:else if !writing && !active && onpick}
      <button type="button" class="pick" onclick={onpick}>Change this message</button>
    {/if}
  {/if}
</article>

<style>
  /* How a line stands is the reader's choice, `data-lines` on the page: as text, as
     cards or as bubbles. Everything about it is here, and it is the same in each look. */
  article {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    min-width: 0;
    font: var(--weight) var(--told-size) / var(--told-high) var(--told);
  }
  .event,
  .tools,
  .pick {
    grid-column: 1 / -1;
  }
  .said {
    position: relative;
    min-width: 0;
  }
  .side {
    display: none;
  }
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 10px;
    margin-bottom: 2px;
  }
  h2 {
    color: var(--voice);
    font: 700 1.04em / 1.3 var(--head);
    overflow-wrap: anywhere;
  }
  .narrator h2 {
    color: var(--gold);
  }
  .event {
    display: flex;
    align-items: center;
    gap: 7px;
    margin-bottom: 4px;
    color: var(--gold);
    font-size: 14px;
    font-weight: 600;
  }
  .event.out {
    color: var(--mut);
  }
  /* Muted, and still easy enough to read. */
  .hidden {
    --ink: var(--mut);
    color: var(--mut);
  }
  .hidden .side,
  .hidden .picture {
    filter: grayscale(1);
  }
  .picture {
    display: block;
    max-width: min(100%, 420px);
    margin: 10px 0 4px;
    overflow: hidden;
    border-radius: var(--r);
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    margin: 2px 0 -8px -9px;
  }
  .at {
    min-width: 44px;
    color: var(--mut);
    font-size: 14px;
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  /* Only for the keyboard. Everyone else taps the message. */
  .pick {
    position: absolute;
    bottom: -20px;
    left: 0;
    padding: 2px 10px;
    border-radius: var(--r);
    background: var(--soft);
    font-size: 14px;
    font-weight: 600;
  }
  .pick:not(:focus-visible) {
    width: 1px;
    height: 1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .writing {
    color: var(--mut);
    font-size: 15px;
    font-weight: 600;
  }
  textarea {
    field-sizing: content;
    display: block;
    width: 100%;
    min-height: 100px;
    max-height: 60vh;
    margin-block: 6px;
    padding: 9px 11px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r);
    background: var(--field);
    line-height: 1.55;
    resize: vertical;
  }
  .save {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .you .tools {
    justify-content: flex-end;
    margin: 2px -9px -8px 0;
  }

  /* As text: the name begins the line, as in a play. */
  :global(:root:not([data-lines="cards"], [data-lines="bubbles"])) article:not(.aside) {
    & .top {
      display: contents;
    }
    & h2 {
      float: left;
      /* No taller than the line, or the next one would stand beside it too. */
      margin: 0 0.5em -5px 0;
      line-height: inherit;
    }
    & .top > :global(:not(h2)) {
      float: right;
      margin: -4px 0 -4px 8px;
    }
    & .top > :global(button) {
      margin-block: var(--tag-out, -4px);
    }
    /* What is said and what is done stay apart, also in one's own lines. */
    &.you h2 {
      color: var(--acc);
    }
  }

  /* As cards: a face at the side, on a surface of its own. */
  :global(:root[data-lines="cards"]) article:not(.aside) {
    grid-template-columns: auto minmax(0, 1fr);
    & .said {
      grid-column: 1 / -1;
      padding: 9px 14px 10px;
      border-radius: var(--r-big);
      background: var(--panel);
    }
    &:has(> .side) .said {
      grid-column: 2;
      border-start-start-radius: 0;
      border-end-start-radius: 0;
    }
    & .side {
      display: grid;
      width: 62px;
      --r-face: 0px;
      overflow: hidden;
      border-radius: var(--r-big) 0 0 var(--r-big);
      background: var(--voice-deep);
    }
    &.narrator .said,
    &.you .said {
      border-left: 5px solid var(--gold);
      border-start-start-radius: min(var(--r-big), 5px);
      border-end-start-radius: min(var(--r-big), 5px);
    }
    &.you .said {
      border-color: var(--acc);
    }
  }

  /* As bubbles: whoever plays stands on the right. */
  :global(:root[data-lines="bubbles"]) article:not(.aside) {
    grid-template-columns: auto minmax(0, 1fr);
    column-gap: 8px;
    & .side {
      display: block;
      align-self: end;
      width: 40px;
    }
    & .said {
      grid-column: 1 / -1;
    }
    &:not(.narrator) .said {
      justify-self: start;
      max-width: 88%;
      padding: 8px 14px 9px;
      border-radius: var(--r-big);
      border-end-start-radius: min(var(--r-big), 6px);
      background: var(--bubble, var(--voice-soft));
    }
    &:has(> .side) .said {
      grid-column: 2;
    }
    &.you .said {
      justify-self: end;
      border-end-start-radius: var(--r-big);
      border-end-end-radius: min(var(--r-big), 6px);
      background: var(--bubble, var(--mine));
    }
  }
  .narrator .said > :global(.text) {
    font-style: italic;
  }
  .narrator .said > :global(.text em) {
    font-style: normal;
  }

  /* Out of character: a slip of paper laid on the story, whoever wrote it. */
  .aside {
    margin: 0;
    padding: 9px 14px;
    border: 1.5px dashed var(--edge);
    border-radius: var(--r);
    background: var(--panel);
    font: var(--weight) 15.5px/1.45 var(--ui);
  }
  .aside h2 {
    color: var(--ink);
    font: 700 15px/1.4 var(--ui);
  }
  .note {
    color: var(--mut);
    font-size: 14px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 12px;
  }
  .share {
    min-height: 32px;
    color: var(--acc);
    font-size: 15px;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  @media (max-width: 640px) {
    article {
      --tag-out: -9px;
    }
    .share {
      min-height: 44px;
    }
  }
</style>
