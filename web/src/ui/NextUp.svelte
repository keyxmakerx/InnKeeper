<script lang="ts">
  import type { Speaker } from "./cast";
  import Icon from "./Icon.svelte";
  import ModelTag from "./ModelTag.svelte";
  import Portrait from "./Portrait.svelte";
  import { voiceClass } from "./theme";

  type Props = {
    who: Speaker;
    /** How long until they write. The line fills up in that time. */
    seconds: number;
    /** It holds while the person is writing. */
    held?: boolean;
    /** It holds until the person goes on. */
    paused?: boolean;
    /** It is the person's turn first. */
    yours?: boolean;
    /** They have begun, and what they say is not there yet. */
    thinking?: boolean;
    /** How long that takes, in words. */
    wait?: string;
    /** Given while there is something to wait for. Lets them speak now. */
    ongo?: () => void;
    /** Given when the person asked for them. Lets someone else go first after all. */
    onundo?: () => void;
  };

  let { who, seconds, held = false, paused = false, yours = false, thinking = false, wait, ongo, onundo }: Props = $props();
  const told = $derived(thinking && !held && !paused && !yours ? wait : undefined);
</script>

<!-- Who speaks next, while there is still time to cut in. -->
<div class={["next", who.narrator ? "narrator" : voiceClass(who.accent ?? "gray"), { held: held || paused || yours }]}>
  {#if !who.narrator}<Portrait name={who.name} src={who.src} accent={who.accent} size="tiny" />
  {:else}<Icon name="quill" size={20} />{/if}
  <!-- Read aloud once for each speaker. Holding is not news to whoever is typing. -->
  <span class="unseen" role="status">{paused || yours ? "" : `${who.name} is about to write.`}{told ? ` ${told}` : ""}</span>
  <span aria-hidden="true">{yours ? `Your turn. ${who.name} waits.` : held && !paused ? `${who.name} waits while you write` : thinking ? `${who.name} is thinking…` : paused || onundo ? `${who.name} speaks next` : `${who.name} is about to write`}</span>
  {#if who.model}<ModelTag model={who.model} who={who.name} />{/if}
  {#if ongo && !held && !paused && !yours}<button type="button" onclick={ongo}>Go on</button>{/if}
  {#if onundo}<button type="button" onclick={onundo}>Undo</button>{/if}
  <!-- Nobody knows how long they think, and a full line would look like "ready". -->
  {#if told}<p aria-hidden="true">{told}</p>{/if}
  {#if !thinking}{#key who.id}<span class="line"><span style:animation-duration="{seconds}s"></span></span>{/key}{/if}
</div>

<style>
  .next {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 9px;
    color: var(--mut);
    font-size: 15px;
    font-weight: 600;
  }
  p {
    flex: 1 0 100%;
    font-weight: 400;
  }
  .narrator {
    --voice: var(--gold);
  }
  .next > :global(svg) {
    color: var(--gold);
  }
  button {
    min-height: 32px;
    color: var(--acc);
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .line {
    flex: 1 1 40px;
    max-width: 120px;
    height: 3px;
    overflow: hidden;
    border-radius: min(var(--r), 2px);
    background: var(--line);
  }
  .line span {
    display: block;
    height: 100%;
    background: var(--voice);
    transform-origin: 0 50%;
    animation: fill linear both;
  }
  .held .line span {
    animation-play-state: paused;
  }
  @keyframes fill {
    from {
      transform: scaleX(0);
    }
  }
  @media (max-width: 640px) {
    /* As high with a button as without. The button needs the room of the model. */
    .next {
      min-height: 44px;
    }
    .next:has(button) > :global(.still) {
      display: none;
    }
    button {
      min-height: 44px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .line {
      display: none;
    }
  }
</style>
