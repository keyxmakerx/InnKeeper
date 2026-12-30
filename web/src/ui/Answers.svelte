<script lang="ts">
  import type { Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import Icon from "./Icon.svelte";
  import Portrait from "./Portrait.svelte";
  import type { Accent } from "./theme";

  type Props = {
    text: string;
    onsend: () => void;
    /**
     * A reply is arriving, or they are talking among themselves. Send is there
     * too as soon as something is written, and `onsend` then ends the reply.
     */
    onstop?: () => void;
    /** `WriteTabs`, where one talks about the story beside it and not in this box. */
    tabs?: Snippet;
    /** Out of character: about the story and not part of it. Not with `tabs`. */
    aside?: boolean;
    /** Who answers next. Empty while anyone may. */
    next?: string;
    /** Who else reads something out of character. The AI that answers it always does. */
    reader?: string;
    readers?: readonly { value: string; label: string }[];
    /** Lets anyone answer again. */
    onanyone: () => void;
    /** While they talk. `at` is the reply being written, or the next one. `of` only after a message, where it says how many may follow. `busy` while a reply is arriving. */
    talk?: { at: number; of?: number; paused: boolean; busy: boolean };
    /** Holds them after the reply being written, for the person to say something. */
    mine?: { next: boolean; onclick: () => void };
    /** A narrator who stands beside the cast. Leave out where one voices everyone. */
    narrator?: { name: string; next: boolean; onclick: () => void };
    /** Has the message written for the person. It goes into the box and is not sent.
     * Left out it keeps its place. `null` where nothing ever writes for them. */
    suggest?: { label: string; onclick: () => void } | null;
    /** Who the person is playing, once they have several to choose from. */
    playing?: { name: string; src?: string; accent?: Accent; onclick: () => void };
    /** Who alone can ask the AI outside the story, if that is somebody else. */
    asker?: string;
  };

  let {
    text = $bindable(),
    onsend,
    onstop,
    tabs,
    aside = $bindable(false),
    next,
    reader = $bindable(""),
    readers = [],
    onanyone,
    talk,
    mine,
    narrator,
    suggest,
    playing,
    asker,
  }: Props = $props();

  // With a keyboard on screen, Enter is for a new line.
  const typing = new MediaQuery("(hover: hover) and (pointer: fine)");
  let box: HTMLTextAreaElement;
  /** The box with one line in it, in pixels, and a little more. */
  const ONE_LINE = 56;

  // The button that was pressed goes away. On a phone this would bring up the keyboard.
  export function back() {
    if (typing.current) box.focus();
  }
  const then = (what: () => void) => () => {
    what();
    back();
  };

  function send() {
    if (!text.trim()) return;
    onsend();
    box.focus();
  }

  /** On a phone what is written takes the whole width once it needs a second line,
   * with the buttons below it. It keeps that until the box is empty again. */
  let isLong = $state(false);
  $effect(() => {
    if (!text.trim()) isLong = false;
    else if (!isLong) isLong = box.scrollHeight > ONE_LINE;
  });

  type Way = { label: string; onclick?: () => void };
  /** Both keep their place while they cannot be pressed, so that nothing jumps under a finger. */
  const ways = $derived.by((): Way[] => {
    if (aside) return [];
    if (talk) return [{ label: "My turn", onclick: mine && !mine.next ? () => (mine.onclick(), box.focus()) : undefined }];
    const all: Way[] = tabs || suggest === null ? [] : [suggest ? { ...suggest } : { label: "Suggest" }];
    if (narrator) all.push({ label: `Ask ${narrator.name}`, onclick: narrator.next ? undefined : then(narrator.onclick) });
    return all;
  });
  const count = $derived(!talk || talk.paused ? "" : talk.of ? `Reply ${Math.min(talk.at, talk.of)} of up to ${talk.of}` : `Reply ${talk.at}`);
  /** Said aloud, unlike the count. */
  const held = $derived(talk?.paused ? (talk.busy ? "Pausing…" : mine?.next ? "Your turn" : "Paused") : "");
</script>

<!-- What the person could do next, and a place to write it. -->
<form
  class={["answers", { aside, tabbed: tabs }]}
  onsubmit={(event) => {
    event.preventDefault();
    send();
  }}
>
  <p class="about" role="status">
    {#if aside}
      <Icon name="stories" size={15} />
      Not part of the story. An AI outside it answers{asker ? ` once ${asker} asks it to` : ""}.
    {:else if next}{next} speaks next.{/if}
  </p>
  {#if aside}
    <label class="readers">
      Also read by
      <select bind:value={reader}>
        {#each readers as { value, label } (value)}<option {value}>{label}</option>{/each}
      </select>
    </label>
  {:else if next}
    <button type="button" class="undo" onclick={onanyone}>Undo</button>
  {/if}
  {@render tabs?.()}
  <div class="rows">
    {#each ways as way, index (index)}
      <div class="row">
        {#if way.onclick}
          <button type="button" class="way" onclick={way.onclick}>
            <span class="n" aria-hidden="true">{index + 1}</span><span>{way.label}</span>
          </button>
        {:else}
          <div class="way still">
            <span class="n" aria-hidden="true">{index + 1}</span>
            <span aria-hidden="true">{way.label}</span>
          </div>
        {/if}
        {#if talk && index === 0 && !aside}<span class="count"><span role="status">{held}</span>{count}</span>{/if}
      </div>
    {/each}
    <div class={["way", "write", { long: isLong }]}>
      <span class="n" aria-hidden="true">{ways.length + 1}</span>
      {#if playing && !aside}
        <button type="button" class="playing" aria-label="You play {playing.name}. Change" title="You play {playing.name}" onclick={playing.onclick}>
          <Portrait name={playing.name} src={playing.src} accent={playing.accent} size="tiny" /><Icon name="up" size={12} />
        </button>
      {/if}
      <textarea
        autocomplete="off"
        bind:this={box}
        bind:value={text}
        rows="1"
        aria-label={aside ? "Your message, out of character" : "Your message"}
        placeholder={aside ? "Say it as yourself" : playing ? `What does ${playing.name} do?` : "Say or do something"}
        onkeydown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.isComposing || !typing.current) return;
          event.preventDefault();
          send();
        }}
      ></textarea>
      {#if !tabs}
        <button
          type="button"
          class="ooc"
          aria-pressed={aside}
          aria-label="OOC, out of character"
          title="Out of character"
          onclick={() => {
            aside = !aside;
            box.focus();
          }}
        >
          {#if aside}<Icon name="done" size={13} />{/if}OOC
        </button>
      {:else if suggest}
        <button type="button" class="ooc suggest" onclick={suggest.onclick}>{suggest.label}</button>
      {/if}
      {#if onstop}
        <button type="button" class="send" aria-label="Stop" title="Stop" onclick={onstop}><Icon name="stop" /></button>
      {/if}
      {#if !onstop || text.trim()}
        <button type="submit" class={["send", { ready: text.trim() }]} aria-label="Send" aria-disabled={!text.trim()}>
          <Icon name="send" />
        </button>
      {/if}
    </div>
  </div>
</form>

<style>
  .answers {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 8px;
  }
  .about {
    display: flex;
    align-items: center;
    gap: 7px;
    color: var(--mut);
    font-size: 14px;
  }
  .about:empty {
    display: none;
  }
  .undo {
    min-height: 32px;
    color: var(--acc);
    font-size: 14px;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .readers {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 6px;
    color: var(--mut);
    font-size: 14px;
  }
  select {
    min-height: 34px;
    max-width: 200px;
    padding: 0 8px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r);
    background: var(--panel);
    color: var(--ink);
    font-weight: 600;
  }
  .rows {
    display: grid;
    flex: 1 0 100%;
    grid-template-columns: minmax(0, 1fr);
    min-width: 0;
    border-radius: var(--r-big);
    background: var(--panel);
  }
  .way {
    position: relative;
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 46px;
    padding: 0 8px 0 16px;
    font: var(--weight) var(--answer-size, 16px) / 1.25 var(--told);
    text-align: left;
  }
  .row {
    position: relative;
    display: flex;
    align-items: center;
  }
  .row > .way {
    flex: 1;
    width: auto;
  }
  /* Beside the ways and not one of them. */
  .count {
    flex: none;
    padding: 0 16px;
    color: var(--mut);
    font: 500 14px/1.25 var(--ui);
    font-variant-numeric: tabular-nums;
  }
  .n {
    flex: none;
    color: var(--acc);
    font: 700 1.06em/1 var(--head);
  }
  .still {
    color: var(--mut);
  }
  .still .n {
    color: inherit;
  }
  .write {
    align-items: flex-end;
    gap: 4px;
    padding-right: 5px;
  }
  .write > .n {
    align-self: flex-start;
    margin: 15px 8px 0 0;
  }
  textarea {
    field-sizing: content;
    flex: 1;
    min-width: 0;
    min-height: 46px;
    max-height: 30svh;
    padding: 12px 0;
    border: 0;
    outline: 0;
    background: none;
    resize: none;
  }
  /* The whole row says that this is where one types. */
  .write:has(textarea:focus-visible) {
    border-radius: min(var(--r-big), 20px);
    outline: 2px solid var(--acc);
    outline-offset: -2px;
  }
  .aside .rows {
    outline: 1.5px dashed var(--edge);
    outline-offset: -2px;
  }
  .playing {
    display: flex;
    flex: none;
    align-items: center;
    gap: 3px;
    height: 44px;
    padding: 0 5px 0 0;
  }
  .ooc {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 4px;
    min-height: 44px;
    padding: 0 7px;
    color: var(--mut);
    font: 700 12px/1 var(--ui);
    letter-spacing: 0.05em;
  }
  .suggest {
    color: var(--acc);
    font-size: 14px;
    letter-spacing: 0;
  }
  .tabbed {
    row-gap: 6px;
  }
  .tabbed > :global(.tabs) {
    flex: 1 0 100%;
  }
  .ooc:hover {
    color: var(--ink);
  }
  .ooc[aria-pressed="true"] {
    min-height: 32px;
    margin: 6px 4px;
    border-radius: var(--r-pill);
    background: var(--ink);
    color: var(--bg);
  }
  .send {
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: var(--r-round);
  }
  .send:hover {
    color: var(--acc);
  }
  .send.ready {
    height: 40px;
    margin: 0 0 3px;
    background: var(--fill);
    color: var(--onfill);
  }
  @media (max-width: 640px) {
    .write.long {
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    .long textarea {
      flex: 1 0 calc(100% - 60px);
      padding-bottom: 2px;
    }
    .long .playing {
      order: 1;
      margin-right: auto;
    }
    .long :is(.ooc, .send) {
      order: 2;
    }
  }
</style>
