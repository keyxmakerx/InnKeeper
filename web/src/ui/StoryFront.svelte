<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "./Button.svelte";

  type Props = {
    title: string;
    line: string;
    src?: string;
    ontitle: (title: string) => void;
    online: (line: string) => void;
    onpicture: () => void;
    /** Below the title, such as how open the story is. */
    badge?: Snippet;
    /** Beside the buttons, for an `UndoButton`. */
    undo?: Snippet;
    /** What to do with the story: carry on, start fresh. */
    children: Snippet;
  };

  let { title, line, src, ontitle, online, onpicture, badge, undo, children }: Props = $props();

  // They grow with what is written, but stay one paragraph.
  const oneLine = (text: string) => text.replace(/\s*\n\s*/g, " ");
  const noEnter = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.isComposing) event.preventDefault();
  };
</script>

<!-- The top of a story's page: a `Front` whose words are changed where they stand. -->
<section class="front" aria-label="Front page" data-part="front">
  <div class="scene">
    <div class={["art", { unlit: !src }]}>{#if src}<img {src} alt="" />{/if}</div>
    <div class="change darkroom"><Button small icon="edit" onclick={onpicture}>Change picture</Button></div>
  </div>
  <div class="name">
    <div class="paper">
      <textarea
        autocomplete="off"
        class="called"
        rows="1"
        aria-label="Title"
        placeholder="Name this story"
        value={title}
        onkeydown={noEnter}
        oninput={(event) => ontitle(oneLine(event.currentTarget.value))}
      ></textarea>
    </div>
    {#if badge}<div class="badge">{@render badge()}</div>{/if}
    <textarea
      autocomplete="off"
      class="line"
      rows="1"
      aria-label="In a few words"
      placeholder="A line for this page, in a few words. No AI reads it."
      value={line}
      onkeydown={noEnter}
      oninput={(event) => online(oneLine(event.currentTarget.value))}
    ></textarea>
  </div>
  <div class="do">{@render children()}{@render undo?.()}</div>
</section>

<style>
  .front {
    /* The padding of the page around it. */
    --side: var(--page-side, 34px);
    /* How far the name reaches up into the picture. */
    --into: 84px;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .scene {
    position: relative;
    margin: 0 calc(var(--side) * -1);
  }
  .art {
    position: relative;
    height: clamp(230px, 40vh, 380px);
    overflow: hidden;
  }
  /* It ends in the colour of the page, where the name begins. */
  .art::after {
    content: "";
    position: absolute;
    inset: 0;
    background: var(--veil);
  }
  img {
    width: 100%;
    height: 100%;
    object-position: 50% 55%;
  }
  .change {
    position: absolute;
    top: 14px;
    right: 16px;
  }
  .name {
    position: relative;
    z-index: 1;
    max-width: 760px;
    margin-top: calc(var(--into) * -1);
  }
  textarea {
    display: block;
    field-sizing: content;
    min-width: min(100%, 220px);
    max-width: 100%;
    padding: 0;
    border: 0;
    border-bottom: 1.5px solid transparent;
    background: none;
    color: inherit;
    resize: none;
  }
  @supports not (field-sizing: content) {
    textarea {
      width: 100%;
    }
  }
  textarea:hover {
    border-color: var(--edge);
  }
  textarea:focus-visible {
    border-color: currentColor;
    border-radius: var(--r-tag);
  }
  .called {
    font: 700 38px/1.03 var(--head);
    letter-spacing: var(--tight);
    text-wrap: balance;
  }
  .badge {
    display: flex;
    margin-top: 7px;
  }
  .line {
    margin-top: 5px;
    color: var(--mut);
    font-size: 16px;
    line-height: 1.4;
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-top: 16px;
  }
  @media (max-width: 640px) {
    .front {
      --side: var(--page-side, 16px);
      --into: 72px;
    }
    .art {
      height: 250px;
    }
    .called {
      font-size: 31px;
    }
  }
</style>
