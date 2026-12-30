<script lang="ts">
  import "./control.css";
  import { onDestroy, type Snippet, tick, untrack } from "svelte";
  import Button from "./Button.svelte";
  import Choice from "./Choice.svelte";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  import { type Adjust, NotAdjusted, type Reader, readerNames, type SectionValue } from "./readers";

  type Props = {
    section: SectionValue;
    first: boolean;
    last: boolean;
    adjust?: Adjust;
    /** One line in the opened question, such as which AI will read the section. */
    asks?: Snippet<[section: SectionValue]>;
    readers: readonly Reader[];
    /** What an empty text asks for. */
    hint?: string;
    /** A line below the text. "Folded" puts it behind a button beside the reader. */
    more?: Snippet<[section: SectionValue]>;
    has?: "shown" | "folded";
    /** Right below the text, such as advice on it. */
    below?: Snippet<[section: SectionValue]>;
    /** Beside the reader, for an `UndoButton`. */
    undo?: Snippet;
    onchange: (section: SectionValue, typing: boolean) => void;
    onmove: (by: -1 | 1) => void;
    onremove: () => void;
  };

  let { section, first, last, adjust, asks, readers, hint, more, has, below, undo, onchange, onmove, onremove }: Props = $props();

  const id = $props.id();
  const wishes = ["Shorter", "Darker", "Funnier", "More detail"];
  // One set earlier or by an import stays in the list, so that it shows as it is.
  const offered = $derived(readers.includes(section.reader) ? readers : [...readers, section.reader]);
  const readerOptions = $derived(offered.map((value) => ({ value, label: readerNames[value] })));
  const named = $derived(section.title.trim() || "Untitled section");

  let asking = $state(false);
  let unfolded = $state(false);
  let wish = $state("");
  let asked = "";
  let running = $state<AbortController>();
  /** Why the last one did not work. */
  let failed = $state<string>();
  let draft = $state<{ text: string; from: string }>();
  let asker = $state<HTMLInputElement>();
  let answer = $state<HTMLElement>();

  onDestroy(() => running?.abort());

  const change = (part: Partial<SectionValue>, typing = false) =>
    onchange({ ...section, ...part }, typing);

  async function toggleAsking() {
    asking = !asking;
    await tick();
    asker?.focus();
  }

  async function ask(what: string) {
    if (!adjust || !adjustable || !what.trim()) return;
    running?.abort();
    const mine = new AbortController();
    running = mine;
    asked = what;
    failed = undefined;
    const from = section.text;
    try {
      const text = await adjust($state.snapshot(section), what, mine.signal);
      if (running !== mine) return;
      draft = { text, from };
      asking = false;
      wish = "";
      running = undefined;
      await tick();
      answer?.focus();
    } catch (error) {
      if (running !== mine) return;
      running = undefined;
      failed = error instanceof NotAdjusted ? error.message : "That did not work.";
    }
  }

  function stop() {
    running?.abort();
    running = undefined;
  }

  // A note for no AI is not sent to one either.
  const adjustable = $derived(!!adjust && !section.locked && section.reader !== "nobody");
  // Also when Undo or another device locks it.
  $effect(() => {
    if (adjustable) return;
    stop();
    asking = false;
    draft = undefined;
    failed = undefined;
  });

  // A new text may hold what only the reader of that moment may know. So it goes
  // with any change of the reader, also from Undo or another device.
  const reader = $derived(section.reader);
  $effect(() => {
    void reader;
    untrack(stop); // not when a request starts
    draft = undefined;
  });
</script>

<section role="group" class={{ locked: section.locked }} aria-label={named}>
  <div class="top">
    <input
      autocomplete="off"
      class="title"
      aria-label="Section name"
      value={section.title}
      placeholder="Name this section"
      readonly={section.locked}
      oninput={(event) => change({ title: event.currentTarget.value }, true)}
    />
    {#if adjustable}
      <button type="button" class="adjust" aria-expanded={asking} onclick={toggleAsking}>
        Adjust with AI<Icon name="down" size={13} />
      </button>
    {/if}
    {#if section.locked}
      <button type="button" class="lock" aria-label="Locked. Unlock {named}" onclick={() => change({ locked: !section.locked })}>
        <Icon name="lock" size={16} />Locked
      </button>
    {:else}
      <IconButton icon="unlock" label="Lock {named}, so the assistant can’t change it" onclick={() => change({ locked: !section.locked })} />
      <IconButton icon="close" label="Remove {named}" onclick={onremove} />
    {/if}
  </div>

  {#if asking}
    <form
      class="ask"
      onsubmit={(event) => {
        event.preventDefault();
        ask(wish);
      }}
    >
      {#if asks}<div class="asks" id="{id}-asks">{@render asks(section)}</div>{/if}
      <div class="row">
        {#each wishes as one (one)}
          <Button small busy={!!running} onclick={() => ask(one)}>{one}</Button>
        {/each}
      </div>
      <div class="row">
        <input
          autocomplete="off"
          bind:this={asker}
          class="control wish"
          aria-label="What should change"
          aria-describedby={asks && `${id}-asks`}
          placeholder="Or say what should change"
          bind:value={wish}
        />
        {#if running}
          <Button icon="stop" onclick={stop}>Stop</Button>
        {:else}
          <Button look="main" type="submit">Adjust</Button>
        {/if}
      </div>
      <p role="status" class="state">
        {#if running}Writing…{:else if failed}{failed} Your text has not changed.{/if}
      </p>
    </form>
  {/if}

  {#if draft}
    <!-- Focused when it arrives, so that it is read aloud and easy to find. -->
    <div class="draft" role="group" aria-label="New wording for {named}" tabindex="-1" bind:this={answer}>
      <p class="new">{draft.text}</p>
      <details>
        <summary>Your text now</summary>
        <p>{section.text || "Nothing yet."}</p>
      </details>
      {#if draft.from !== section.text}
        <p class="warn">You have changed your text since asking. Keeping this replaces it.</p>
      {/if}
      <div class="row">
        <b>New wording</b>
        <Button
          small
          look="main"
          icon="done"
          onclick={() => {
            change({ text: draft!.text });
            draft = undefined;
          }}>Keep</Button
        >
        <Button small icon="retry" busy={!!running} onclick={() => ask(asked)}>Try again</Button>
        <Button
          small
          onclick={() => {
            stop();
            draft = undefined;
          }}>Leave mine</Button
        >
      </div>
      <p role="status" class="state">
        {#if running}Writing…{:else if failed}{failed}{/if}
      </p>
    </div>
  {/if}

  <textarea
    autocomplete="off"
    class="text"
    aria-label="{named}, text"
    rows="1"
    placeholder={hint ?? "Nothing written yet"}
    readonly={section.locked}
    value={section.text}
    oninput={(event) => change({ text: event.currentTarget.value }, true)}
  ></textarea>
  {@render below?.(section)}
  {#if more && (has === "shown" || (has && unfolded))}<div id="{id}-more">{@render more(section)}</div>{/if}

  <div class="foot">
    <label for="{id}-reader">Read by</label>
    <Choice
      quiet
      id="{id}-reader"
      options={readerOptions}
      bind:value={() => section.reader, (value) => change({ reader: value as Reader })}
    />
    {#if more && has === "folded"}
      <IconButton
        icon="more"
        label="More for {named}"
        aria-expanded={unfolded}
        aria-controls={unfolded ? `${id}-more` : undefined}
        onclick={() => (unfolded = !unfolded)}
      />
    {/if}
    {@render undo?.()}
    <span class="moves">
      <IconButton
        icon="up"
        label="Move {named} up"
        data-move="-1"
        aria-disabled={first}
        onclick={() => first || onmove(-1)}
      />
      <IconButton
        icon="down"
        label="Move {named} down"
        data-move="1"
        aria-disabled={last}
        onclick={() => last || onmove(1)}
      />
    </span>
  </div>
</section>

<style>
  section,
  .ask,
  .draft {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 9px;
  }
  section {
    gap: 4px;
  }
  .top,
  .foot,
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .top,
  .foot {
    gap: 2px 4px;
  }
  .asks {
    color: var(--mut);
    font-size: 14px;
  }
  .title {
    flex: 1 1 120px;
    min-width: 0;
    padding: 3px 0;
    border: 0;
    border-bottom: 1.5px solid transparent;
    background: none;
    color: var(--voice, var(--acc));
    font: 700 19px/1.25 var(--head);
  }
  .title:not(:read-only):hover {
    border-color: var(--edge);
  }
  .title:focus-visible {
    border-color: var(--acc);
    border-radius: var(--r-tag);
  }
  .adjust,
  .lock {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 34px;
    padding: 0 10px;
    border-radius: var(--r);
    font-size: 14px;
    font-weight: 600;
  }
  .adjust > :global(svg) {
    color: var(--mut);
    transition: rotate 0.28s var(--ease);
  }
  .adjust:hover,
  .adjust[aria-expanded="true"] {
    background: var(--soft);
  }
  .adjust[aria-expanded="true"] > :global(svg) {
    rotate: 180deg;
  }
  .lock {
    background: var(--soft);
    color: var(--acc);
    font-size: 13px;
  }
  .lock:hover {
    background: var(--line);
    color: var(--ink);
  }
  /* The words sit on the page, not in a box: a line beside them says "yours". */
  .text {
    field-sizing: content;
    display: block;
    width: 100%;
    max-height: 60vh;
    padding: 2px 6px 2px 13px;
    --side: var(--edge);
    border: 0;
    border-left: 2px solid var(--side);
    border-image: linear-gradient(#0000, var(--side) 12% 88%, #0000) 1;
    background: none;
    line-height: 1.5;
    resize: none;
  }
  .text:not(:read-only):hover {
    --side: var(--ink);
  }
  .text:focus-visible {
    --side: var(--acc);
    border-image: none;
    border-radius: var(--r);
    outline-offset: 0;
    background: var(--field);
  }
  .locked .text {
    border-left-style: dashed;
    border-image: none;
    color: var(--mut);
  }
  /* Where text boxes cannot grow by themselves, leave room and let them be pulled. */
  @supports not (field-sizing: content) {
    .text {
      min-height: 96px;
      resize: vertical;
    }
  }
  .ask,
  .draft {
    margin: 4px 0 6px 15px;
    padding: 12px;
    border-radius: var(--r);
    background: var(--soft);
  }
  .draft {
    border-radius: var(--r);
    background: linear-gradient(90deg, color-mix(in srgb, var(--gold) 22%, var(--panel)), var(--panel) 40%);
  }
  .draft b {
    color: var(--gold);
    font-size: 14px;
  }
  .new,
  details p {
    max-height: 40vh;
    overflow-y: auto;
    overflow-wrap: anywhere;
    white-space: pre-line;
  }
  summary {
    min-height: 30px;
    color: var(--mut);
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
  }
  .warn {
    color: var(--bad);
    font-weight: 600;
  }
  .wish {
    flex: 1 1 180px;
    width: auto;
  }
  .state {
    font-size: 14px;
  }
  .state:empty {
    display: none;
  }
  .foot {
    min-height: 36px;
    padding-left: 15px;
  }
  /* A long reader is cut short before the buttons are pushed to a new line. */
  .foot {
    flex-wrap: nowrap;
  }
  .foot > :not(:global(.choice)) {
    flex: none;
  }
  .foot label {
    color: var(--mut);
    font-size: 13px;
  }
  .moves {
    display: flex;
    margin-left: auto;
    opacity: 0;
  }
  section:hover .moves,
  .moves:focus-within {
    opacity: 1;
  }
  .moves :global([aria-disabled="true"]) {
    opacity: 0.4;
    cursor: not-allowed;
  }
  @media (hover: none), (max-width: 640px) {
    .moves {
      opacity: 1;
    }
  }
  @media (max-width: 640px) {
    .adjust,
    .lock {
      min-height: 44px;
    }
    .ask,
    .draft {
      margin-left: 0;
    }
  }
</style>
