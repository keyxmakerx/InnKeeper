<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "./Button.svelte";
  import type { Speaker } from "./cast";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  import ModelTag from "./ModelTag.svelte";
  import PlayedBy from "./PlayedBy.svelte";
  import Speech from "./Speech.svelte";
  import { voiceClass } from "./theme";

  type Props = {
    /** Leave out for what the person wrote. */
    who?: Speaker;
    text: string;
    /** Out of character. Says who else reads it. It is then a slip of paper and not the story. */
    aside?: string;
    /** Still arriving. */
    writing?: boolean;
    /** Which moment of how many, counting from 1. */
    at: number;
    count: number;
    onat: (at: number) => void;
    onread: () => void;
    onmodel?: () => void;
    oncopy?: (address: string) => void;
    /** Under the words, such as a `NextUp` or a `StoryNote`. */
    after?: Snippet;
    /** More buttons, such as write again. */
    tools?: Snippet;
  };

  let { who, text, aside, writing, at, count, onat, onread, onmodel, oncopy, after, tools }: Props = $props();

  // The panel takes the height its words need, and gets there smoothly.
  let words = $state(0);
  let below = $state(0);
  let box = $state<HTMLElement>();
  let more = $state(false);
  // Not while it is still growing, or the newest line would fade.
  const look = () =>
    (more =
      !!box &&
      box.clientHeight >= parseFloat(getComputedStyle(box).maxHeight) - 1 &&
      box.scrollHeight - box.scrollTop - box.clientHeight > 8);
  $effect(() => {
    void words;
    look();
  });
  $effect(() => {
    void at;
    box?.scrollTo(0, 0);
  });
</script>

<!-- One moment of the story, under whoever says it. -->
<article
  class={[{ aside }, who ? !who.narrator && voiceClass(who.accent ?? "gray") : "you"]}
  aria-label="{who?.name ?? 'You'}, {at} of {count}"
  aria-busy={writing}
>
  <div class="top">
    <h2>{#if who?.narrator && !aside}<Icon name="quill" size={18} />{/if}{who?.name ?? "You"}</h2>
    {#if who?.model}<ModelTag model={who.model} who={who.name} onclick={onmodel} />{/if}
    {#if who?.player}<PlayedBy player={who.player} />{/if}
  </div>
  {#if aside}<p class="note">{who ? "Not part of the story, and " : "Out of character, "}{aside}.</p>{/if}
  <!-- Long words scroll here, and may hold nothing to press. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    bind:this={box}
    class={["text", { more }]}
    style:height={words ? `${words}px` : undefined}
    role="group"
    aria-label="What is said"
    tabindex="0"
    onscroll={look}
    ontransitionend={look}
  >
    <div bind:offsetHeight={words}>
      {#key at}<div class="new"><Speech {text} {oncopy} /></div>{/key}
      <p class="writing" role="status">{writing ? `${who?.name ?? "Someone"} is ${text ? "writing" : "thinking"}…` : ""}</p>
    </div>
  </div>
  <div class="after" style:height="{after ? below : 0}px">
    {#if after}<div bind:offsetHeight={below}>{@render after()}</div>{/if}
  </div>
  <div class="tools">
    <Button small icon="list" onclick={onread}><span class="label">Read back</span></Button>
    <span class="gap"></span>
    <span class="steps">
      <IconButton icon="back" label="Earlier" disabled={at <= 1} onclick={() => onat(at - 1)} />
      <span class="at">{at} of {count}</span>
      <IconButton icon="next" label="Later" disabled={at >= count} onclick={() => onat(at + 1)} />
    </span>
    {@render tools?.()}
  </div>
</article>

<style>
  article {
    width: min(820px, 100% - 44px);
    margin: 0 auto;
    padding: 12px 22px 8px;
    border-top: 4px solid var(--voice, var(--brass));
    transition: border-color 0.45s ease;
    border-radius: 0 0 6px 6px;
    background: var(--glass);
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  h2 {
    min-width: 0;
    color: var(--voice, var(--gold));
    font-size: 22px;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  h2 :global(svg) {
    margin-right: 7px;
    vertical-align: -2px;
  }
  .aside {
    border: 1.5px dashed var(--edge);
    border-top-width: 4px;
    background: var(--panel);
  }
  .aside h2 {
    color: var(--ink);
    font: 700 16px/1.5 var(--ui);
  }
  .aside .text {
    font-size: 16px;
  }
  .note {
    color: var(--mut);
    margin-bottom: 4px;
    font-size: 14px;
  }
  .you h2 {
    color: var(--ink);
  }
  .text {
    /* A nod takes two lines. A long tale takes what the people can spare, and then scrolls. */
    min-height: 60px;
    max-height: min(420px, 36dvh);
    overflow-y: auto;
    font-size: 19px;
    line-height: 1.55;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    transition: height 0.35s ease;
  }
  .more:not(:focus-visible) {
    mask-image: linear-gradient(#000 calc(100% - 44px), #0003);
  }
  .new {
    animation: appear 0.45s ease;
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
  .writing {
    color: var(--mut);
    font-size: 15px;
    font-weight: 600;
  }
  .after {
    overflow: clip;
    overflow-clip-margin: 4px;
    transition: height 0.35s ease;
  }
  .after > div {
    padding: 6px 0 8px;
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
    min-height: 44px;
  }
  .gap {
    flex: 1;
  }
  .steps {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .at {
    min-width: 52px;
    color: var(--mut);
    font-size: 14px;
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  @media (max-width: 640px) {
    article {
      width: 100%;
      padding: 10px 18px 4px;
      border-radius: 0;
    }
    .text {
      font-size: 18px;
    }
    .tools {
      gap: 0;
      margin-right: -10px;
    }
    /* Room for three more buttons beside them. */
    .steps {
      gap: 0;
    }
    .steps > :global(button) {
      width: 36px;
    }
    .at {
      min-width: 44px;
      font-size: 13px;
    }
  }
  @media (max-width: 400px) {
    .label {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
</style>
