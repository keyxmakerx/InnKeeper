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
    /** Beside the buttons, for an `UndoButton`. */
    undo?: Snippet;
    /** What to do with the story: carry on, start fresh. */
    children: Snippet;
  };

  let { title, line, src, ontitle, online, onpicture, undo, children }: Props = $props();

  // They grow with what is written, but stay one paragraph.
  const oneLine = (text: string) => text.replace(/\s*\n\s*/g, " ");
  const noEnter = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.isComposing) event.preventDefault();
  };
</script>

<!-- The top of a story's page. Changed where it stands, like everything below. -->
<section class="darkroom" aria-label="Front page" data-part="front">
  <div class={["view", "melts", { unlit: !src }]}>{#if src}<img {src} alt="" />{/if}</div>
  <div class="over">
    <div class="change"><Button small icon="edit" onclick={onpicture}>Change picture</Button></div>
    <textarea
      autocomplete="off"
      class="title"
      rows="1"
      aria-label="Title"
      placeholder="Name this story"
      value={title}
      onkeydown={noEnter}
      oninput={(event) => ontitle(oneLine(event.currentTarget.value))}
    ></textarea>
    <textarea
      autocomplete="off"
      class="line"
      rows="2"
      aria-label="In a few words"
      placeholder="What is it about, in a few words? No AI reads this."
      value={line}
      onkeydown={noEnter}
      oninput={(event) => online(oneLine(event.currentTarget.value))}
    ></textarea>
    <div class="do">{@render children()}{@render undo?.()}</div>
  </div>
</section>

<style>
  /* Always dark, because the words stand on the picture. */
  section {
    position: relative;
    display: grid;
    min-height: 330px;
    margin: 0 -34px;
    color: var(--ink);
  }
  /* The picture fades into the page below it, and so does its shade. */
  .view {
    --melt: 96px;
    position: absolute;
    inset: 0;
    overflow: hidden;
  }
  .view::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(78deg, color-mix(in srgb, var(--night) 94%, #0000) 5%, color-mix(in srgb, var(--night) 75%, #0000) 46%, #0000 80%);
  }
  img {
    width: 100%;
    height: 100%;
    object-position: 50% 45%;
  }
  .over {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 8px;
    padding: 60px 34px 34px;
  }
  .change {
    position: absolute;
    top: 18px;
    right: 22px;
  }
  textarea {
    field-sizing: content;
    width: 100%;
    padding: 0;
    border: 0;
    border-bottom: 1.5px solid transparent;
    background: none;
    resize: none;
  }
  textarea:hover {
    border-color: #ffffff90;
  }
  textarea:focus-visible {
    border-color: currentColor;
    border-radius: var(--r-tag);
  }
  .title {
    max-width: 620px;
    font: 700 46px/1 var(--head);
  }
  .line {
    max-width: 520px;
    font-size: 17px;
    line-height: 1.4;
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  @media (max-width: 640px) {
    section {
      min-height: 330px;
      margin: 0 -16px;
    }
    .view {
      --melt: 76px;
    }
    .view::after {
      background: linear-gradient(#0000 5%, color-mix(in srgb, var(--night) 88%, #0000) 50%);
    }
    .over {
      padding: 70px 16px 28px;
    }
    .change {
      top: 12px;
      right: 12px;
    }
    .title {
      font-size: 36px;
    }
    .line {
      font-size: 16px;
    }
  }
</style>
