<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  import { melts } from "./melts";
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
    /** Opens the assistant. */
    onhelper?: () => void;
    /** What the assistant is called. */
    helper?: string;
    /** Out of character: about the story and not part of it. */
    aside: boolean;
    /** Who answers next. Empty while anyone may. */
    next?: string;
    /** Who else reads something out of character. The AI that answers it always does. */
    reader: string;
    readers: readonly { value: string; label: string }[];
    /** Lets anyone answer again. */
    onanyone: () => void;
    /** Lets the characters talk among themselves until the scene comes to rest. Leave out while they cannot. */
    ontalk?: () => void;
    /** While they do. `of` only after a message, where it says how many follow. `busy` while a reply is arriving. */
    talk?: { at: number; of?: number; paused: boolean; busy: boolean };
    /** Holds them after the reply being written, and lets them go on. */
    onpause?: () => void;
    /** Holds them there too, for the person to say something. */
    mine?: { next: boolean; onclick: () => void };
    /** A narrator who stands beside the cast. Leave out where one voices everyone. */
    narrator?: { name: string; next: boolean; onclick: () => void };
    /** Has the message written for the person. It goes into the box and is not sent. */
    suggest?: { label: string; onclick: () => void };
    /** Who speaks after whom, such as "Order: Natural", and where to change it. */
    turns?: { label: string; onclick: () => void };
    /** Who the person is playing, once they have several to choose from. */
    playing?: { name: string; src?: string; accent?: Accent; onclick: () => void };
    /** Who alone can ask the AI outside the story, if that is somebody else. */
    asker?: string;
  };

  let {
    text = $bindable(),
    onsend,
    onstop,
    onhelper,
    helper = "the assistant",
    aside = $bindable(),
    next,
    reader = $bindable(),
    readers,
    onanyone,
    ontalk,
    talk,
    onpause,
    mine,
    narrator,
    suggest,
    turns,
    playing,
    asker,
  }: Props = $props();

  // With a keyboard on screen, Enter is for a new line.
  const typing = new MediaQuery("(hover: hover) and (pointer: fine)");
  let box: HTMLTextAreaElement;

  // The button that was pressed goes away. On a phone this would bring up the keyboard.
  export function back() {
    if (typing.current) box.focus();
  }

  function send() {
    if (!text.trim()) return;
    onsend();
    box.focus();
  }
</script>

<form
  class={{ aside }}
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
    <button type="button" class="switch" onclick={onanyone}>Undo</button>
  {/if}
  {#if !aside || talk}
    <div class="bar" {@attach melts}>
      {#if suggest && !talk && !aside}
        <button type="button" class="above" onclick={suggest.onclick}><Icon name="edit" size={16} />{suggest.label}</button>
      {/if}
      {#if ontalk && !talk}
        <button
          type="button"
          onclick={() => {
            ontalk();
            back();
          }}>Let them talk</button
        >
      {/if}
      <!-- These go away once asked. A line in words says what happens next, so nothing here looks switched on. -->
      {#if narrator && !narrator.next}
        <button
          type="button"
          onclick={() => {
            narrator.onclick();
            back();
          }}><Icon name="quill" size={16} />Ask {narrator.name}</button
        >
      {/if}
      {#if talk && mine && !mine.next}
        <button
          type="button"
          onclick={() => {
            mine.onclick();
            box.focus();
          }}>My turn</button
        >
      {/if}
      <span class="held">
        <span role="status">{talk?.paused ? (talk.busy ? "Pausing…" : mine?.next ? "Your turn" : "Paused") : ""}</span>
        {#if talk && !talk.paused}{talk.of ? `${talk.at} of ${talk.of}` : `Reply ${talk.at}`}{/if}
      </span>
      {#if talk && onpause}
        <button type="button" class="hold" onclick={onpause}>
          <Icon name={talk.paused ? "play" : "pause"} size={16} />{talk.paused ? "Continue" : "Pause"}
        </button>
      {:else if turns}
        <button type="button" onclick={turns.onclick}>{turns.label}</button>
      {/if}
    </div>
  {/if}
  <div class="box">
    {#if onhelper}
      <span class="lamp"><IconButton icon="lamp" label="Ask {helper}" onclick={onhelper} /></span>
    {/if}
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
      placeholder={aside ? "Say it as yourself" : playing ? `What does ${playing.name} do?` : "What do you do?"}
      onkeydown={(event) => {
        if (event.key !== "Enter" || event.shiftKey || event.isComposing || !typing.current) return;
        event.preventDefault();
        send();
      }}
    ></textarea>
    {#if suggest && !talk && !aside}
      <button type="button" class="ooc suggest" aria-label={suggest.label} title={suggest.label} onclick={suggest.onclick}>
        <Icon name="edit" size={16} /><span class="word">{suggest.label}</span>
      </button>
    {/if}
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
    {#if onstop}
      <button
        type="button"
        class={["go", { quiet: text.trim() }]}
        aria-label="Stop"
        onclick={onstop}
      >
        <Icon name="stop" />
      </button>
    {/if}
    {#if !onstop || text.trim()}
      <button type="submit" class="go" aria-label="Send" aria-disabled={!text.trim()}>
        <Icon name="send" />
      </button>
    {/if}
  </div>
</form>

<style>
  form {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 8px;
  }
  .about {
    display: flex;
    align-items: center;
    gap: 7px;
    color: var(--about, var(--mut));
    font-size: 14px;
  }
  .about:empty {
    display: none;
  }
  .switch {
    min-height: 32px;
    color: var(--about, var(--acc));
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
    color: var(--about, var(--mut));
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
  .box {
    display: flex;
    flex: 1 0 100%;
    align-items: flex-end;
    gap: 4px;
    min-width: 0;
    padding: 4px;
    border: 1px solid var(--edge);
    border-radius: var(--r-big);
    background: var(--field);
    transition:
      border-color var(--quick),
      box-shadow var(--quick);
  }
  .box:has(textarea:focus) {
    border-color: var(--acc);
    outline: 1px solid var(--acc);
    box-shadow: var(--ring);
  }
  .aside .box {
    border-style: dashed;
  }
  .aside .box:has(textarea:focus) {
    outline: 0;
  }
  .lamp :global(button) {
    width: 44px;
    height: 44px;
    color: var(--gold);
  }
  .playing {
    display: flex;
    flex: none;
    align-items: center;
    gap: 3px;
    height: 44px;
    padding: 0 5px 0 3px;
    border-radius: var(--r);
  }
  .playing:hover {
    background: var(--soft);
  }
  textarea {
    field-sizing: content;
    flex: 1;
    min-width: 0;
    min-height: 44px;
    max-height: 34dvh;
    padding: 10px 4px;
    border: 0;
    outline: 0;
    background: none;
    resize: none;
  }
  .ooc {
    display: inline-flex;
    flex: none;
    align-items: center;
    align-self: center;
    gap: 4px;
    min-height: 32px;
    margin: 0 6px 0 4px;
    padding: 0 9px;
    border: 1px solid var(--edge);
    border-radius: var(--r-pill);
    color: var(--mut);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.06em;
  }
  .ooc:hover {
    background: var(--soft);
    color: var(--ink);
  }
  .suggest {
    margin-right: 0;
    border: 0;
    color: var(--ink);
    font-size: 14px;
    letter-spacing: 0;
  }
  .ooc[aria-pressed="true"] {
    border-color: var(--ink);
    background: var(--ink);
    color: var(--bg);
  }
  .go {
    display: grid;
    flex: none;
    place-items: center;
    width: 46px;
    height: 44px;
    border-radius: var(--r);
    background: var(--fill);
    color: var(--onfill);
  }
  .go:hover {
    background: color-mix(in srgb, var(--fill) 88%, var(--ink));
  }
  .go:active {
    scale: 0.94;
  }
  .quiet,
  .quiet:hover {
    background: var(--soft);
    color: var(--ink);
  }
  .bar {
    display: flex;
    flex: 1 0 100%;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-bottom: 7px;
  }
  .bar button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 34px;
    padding: 0 14px;
    border-radius: var(--r-pill);
    background: var(--knob);
    box-shadow: var(--low);
    color: var(--onknob);
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
  }
  .bar button:hover {
    background: var(--knob-over);
  }
  .bar button:active {
    scale: 0.96;
  }
  .bar .above {
    display: none;
  }
  .held {
    flex: 1;
    color: var(--about, var(--mut));
    font-size: 14px;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  @media (max-width: 640px) {
    select,
    .bar button {
      min-height: 44px;
    }
    /* No room for it in the box: it stands above, with its word, and what doesn't fit there scrolls. */
    .suggest {
      display: none;
    }
    .bar .above {
      display: inline-flex;
    }
    .bar {
      flex-wrap: nowrap;
      margin-inline: -8px;
      padding: 2px 8px 4px;
      overflow-x: auto;
      scrollbar-width: none;
    }
    .bar > * {
      flex-shrink: 0;
    }
    /* So that the last one looks as if it went on, and not cut off. */
    .bar:global([data-more]) {
      mask-image: linear-gradient(90deg, #000 calc(100% - 56px), #0000);
    }
    .ooc,
    .switch {
      min-height: 44px;
    }
    .ooc {
      margin: 0 4px 0 0;
    }
  }
</style>
