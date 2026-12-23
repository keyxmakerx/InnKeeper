<script lang="ts">
  import { differing } from "../../../ui/settle";
  import type { Differs } from "./differs";

  let { all }: { all: readonly Differs[] } = $props();
</script>

<!-- What the original says and what this story says, side by side. What only one has is marked. -->
<div class="two heads" aria-hidden="true"><b>In the original</b><b>In this story</b></div>
{#each all as { id, name, before, now } (id)}
  <section>
    <h3>{name}</h3>
    <div class="two">
      {#each [["In the original", before, now], ["In this story", now, before]] as const as [where, text, other] (where)}
        <p>
          <small>{where}</small>
          {#each differing(text, other) as run, at (at)}{#if run.only}<mark>{run.text}</mark>{:else}{run.text}{/if}{:else}<em>Empty</em>{/each}
        </p>
      {/each}
    </div>
  </section>
{/each}

<style>
  .two {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
  }
  .heads {
    margin-top: 14px;
  }
  section {
    padding: 14px 0;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  h3 {
    margin: 0 0 8px;
    font-size: 19px;
  }
  p {
    min-width: 0;
    margin: 0;
    line-height: 1.5;
    overflow-wrap: anywhere;
    white-space: pre-line;
  }
  /* Written above each text on a phone, and for screen readers everywhere. */
  small {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  mark {
    background: var(--mark);
    color: var(--onmark);
  }
  em {
    color: var(--mut);
  }
  @media (max-width: 640px) {
    .two {
      grid-template-columns: minmax(0, 1fr);
    }
    .heads {
      display: none;
    }
    small {
      position: static;
      display: block;
      width: auto;
      height: auto;
      clip-path: none;
      color: var(--mut);
      font-size: 14px;
    }
  }
</style>
