<script lang="ts">
  import Button from "./Button.svelte";
  import Icon from "./Icon.svelte";

  type Props = {
    /** How many stories use it, this one included. */
    stories: number;
    /** Makes a separate copy for this story. */
    onown: () => void;
  };

  let { stories, onown }: Props = $props();
</script>

{#if stories > 1}
  <p>
    <Icon name="branch" />
    <span><b>Used in {stories} stories.</b> Changes to the text, words and links show in all of them.</span>
    <Button small onclick={onown}>Only in this story</Button>
  </p>
{/if}

<style>
  p {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 10px;
    padding: 8px 12px;
    border-radius: var(--r);
    background: var(--soft);
    font-size: 15px;
    line-height: 1.4;
  }
  span {
    flex: 1 1 220px;
  }
</style>
