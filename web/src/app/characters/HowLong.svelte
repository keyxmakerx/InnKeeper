<script lang="ts">
  import type { TextLength } from "../../engine/types/TextLength";
  import { adviceOn, isTooLong } from "./lengths";

  type Props = {
    /** Undefined for a text that no AI reads. */
    length: TextLength | undefined;
    /** What it is about, where it does not stand right below its box. */
    of?: string;
    /** Begins where the text of a section does. */
    inset?: boolean;
  };
  let { length, of, inset }: Props = $props();

  let line = $state<HTMLElement>();
  /** Until another text is written in. A line that went with the focus would move
   * a button away from under the finger. */
  let isWriting = $state(false);
</script>

<svelte:document
  onfocusin={({ target }) => {
    if (target instanceof HTMLTextAreaElement) {
      isWriting = !!line?.parentElement?.contains(target);
    }
  }}
/>

<!-- How long a text should be. Stands beside its box in an element of their own, and
     shows while somebody writes there or once the text is too long. -->
<div bind:this={line} class={{ inset }}>
  {#if length && (isTooLong(length) || (isWriting && !of))}
    <p>{of ? `${of}: ${adviceOn(length)}` : adviceOn(length)}</p>
  {/if}
</div>

<style>
  .inset {
    padding-left: 15px;
  }
  p {
    margin: 4px 0 0;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.4;
  }
</style>
