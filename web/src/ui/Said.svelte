<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "./Button.svelte";
  import type { Speaker } from "./cast";
  import IconButton from "./IconButton.svelte";
  import ModelTag from "./ModelTag.svelte";
  import Speech from "./Speech.svelte";
  import { voiceClass } from "./theme";

  type Props = {
    /** Leave out for what the person wrote. */
    who?: Speaker;
    text: string;
    /** Still arriving. */
    writing?: boolean;
    /** Which moment of how many, counting from 1. */
    at: number;
    count: number;
    onat: (at: number) => void;
    onread: () => void;
    onmodel?: () => void;
    oncopy?: (address: string) => void;
    /** More buttons, such as write again. */
    tools?: Snippet;
  };

  let { who, text, writing, at, count, onat, onread, onmodel, oncopy, tools }: Props = $props();
</script>

<!-- One moment of the story, under whoever says it. -->
<article
  class={[who ? !who.narrator && voiceClass(who.accent ?? "gray") : "you"]}
  aria-label="{who?.name ?? 'You'}, {at} of {count}"
  aria-busy={writing}
>
  <div class="top">
    <h2>{who?.name ?? "You"}</h2>
    {#if who?.model}<ModelTag model={who.model} who={who.name} onclick={onmodel} />{/if}
  </div>
  <!-- Long words scroll here, and may hold nothing to press. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="text" role="group" aria-label="What is said" tabindex="0">
    <Speech {text} {oncopy} />
    <p class="writing" role="status">{writing ? `${who?.name ?? "Someone"} is writing…` : ""}</p>
  </div>
  <div class="tools">
    <Button small icon="list" onclick={onread}>Read back</Button>
    <span class="gap"></span>
    <IconButton icon="back" label="Earlier" disabled={at <= 1} onclick={() => onat(at - 1)} />
    <span class="at">{at} of {count}</span>
    <IconButton icon="next" label="Later" disabled={at >= count} onclick={() => onat(at + 1)} />
    {@render tools?.()}
  </div>
</article>

<style>
  article {
    width: min(820px, 100% - 44px);
    margin: 0 auto;
    padding: 12px 22px 8px;
    border-top: 4px solid var(--voice, var(--brass));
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
  .you h2 {
    color: var(--ink);
  }
  .text {
    min-height: 88px;
    max-height: min(230px, 30dvh);
    overflow-y: auto;
    font-size: 19px;
    line-height: 1.55;
    overscroll-behavior: contain;
    scrollbar-width: thin;
  }
  .writing {
    color: var(--mut);
    font-size: 15px;
    font-weight: 600;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 2px;
    min-height: 44px;
  }
  .gap {
    flex: 1;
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
      margin-right: -10px;
    }
  }
</style>
