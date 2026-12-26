<script lang="ts">
  import Dialog from "./Dialog.svelte";

  type Props = {
    open: boolean;
    /** The first tab's own words. */
    play: string;
    suggests: boolean;
  };

  let { open = $bindable(), play, suggests }: Props = $props();
</script>

<Dialog title="Where do I write what?" bind:open>
  <dl>
    <dt>{play}</dt>
    <dd>What you say or do in the story. Everybody in the room hears it.<q>“Who was in the cellar last?”</q></dd>
    {#if suggests}
      <dt>Suggest</dt>
      <dd>The AI writes a line for you. Nothing is sent until you send it.<q>I go and listen at the cellar door.</q></dd>
    {/if}
    <dt>Talk about the story</dt>
    <dd>You and an AI outside of the story. Beside it stands who in the story hears of it, and you can change that.<q class="beside">Slower tonight, please.</q></dd>
  </dl>
</Dialog>

<style>
  dt {
    font: 700 17px/1.3 var(--ui);
  }
  dd {
    margin: 2px 0 16px;
    color: var(--mut);
    line-height: 1.4;
  }
  dd:last-child {
    margin-bottom: 0;
  }
  q {
    display: block;
    margin-top: 6px;
    padding: 8px 12px;
    border-radius: var(--r);
    background: var(--soft);
    color: var(--ink);
    quotes: none;
  }
  /* As the box beside the story looks. */
  .beside {
    outline: 1.5px dashed var(--acc);
    outline-offset: -2px;
  }
</style>
