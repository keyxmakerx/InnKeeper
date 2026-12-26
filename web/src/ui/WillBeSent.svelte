<script lang="ts">
  import Fold from "./Fold.svelte";
  import ModelTag from "./ModelTag.svelte";
  import Row from "./Row.svelte";
  import { type LeftPart, type SentPart, shares } from "./sent";

  type Props = {
    /** Whose reply it is for. */
    who: string;
    model: string;
    /** Whose computer reads it, such as "on this computer". */
    reader: string;
    /** In the order they are sent. */
    parts: readonly SentPart[];
    left: readonly LeftPart[];
    /** How many tokens the model can take. */
    room: number;
  };

  let { who, model, reader, parts, left, room }: Props = $props();
  const total = $derived(parts.reduce((sum, { tokens }) => sum + tokens, 0));
  const widths = $derived(shares(parts.map(({ tokens }) => tokens), room));
  let show = $state(false);
</script>

<!-- Exactly what an AI is told for the next reply, and what stayed out. -->
<p class="who"><b>{who}</b> <ModelTag {model} {who} /> <span>{reader}</span></p>
<div class="bar" aria-hidden="true">
  {#each parts as part, index (part.id)}<span style:width="{widths[index]}%"></span>{/each}
</div>
<p class="mut">About {total.toLocaleString()} of {room.toLocaleString()} tokens. A token is a short word or a piece of one.</p>

<h2 class="unseen">What {who} is told</h2>
{#each parts as part (part.id)}
  <Row title={part.name} line={part.from}>
    {#snippet end()}<small>{part.tokens.toLocaleString()}</small>{/snippet}
    <p class="text">{part.text}</p>
  </Row>
{/each}
{#if left.length}
  <div class="left">
    <Fold title="Left out this time" count={left.length} bind:open={show}>
      <ul>{#each left as one (one.id)}<li><b>{one.name}</b><span>{one.why}</span></li>{/each}</ul>
    </Fold>
  </div>
{/if}

<style>
  .who {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
  }
  .who span,
  .mut,
  small,
  li span {
    color: var(--mut);
    font-size: 14px;
  }
  small {
    font-variant-numeric: tabular-nums;
  }
  .bar {
    display: flex;
    gap: 2px;
    height: 12px;
    margin: 12px 0 6px;
    overflow: hidden;
    border-radius: min(var(--r), 3px);
    background: var(--soft);
  }
  .bar span {
    background: var(--acc);
  }
  .bar span:nth-child(even) {
    opacity: 0.65;
  }
  .text {
    max-height: 40dvh;
    overflow-y: auto;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .left {
    margin-top: 18px;
  }
  li {
    padding: 8px 0;
  }
  li b,
  li span {
    display: block;
    overflow-wrap: anywhere;
  }
</style>
