<script lang="ts">
  import Icon from "./Icon.svelte";

  type Props = {
    /** Where this button is, and where the last change was (`History.at`). */
    at: string;
    last: string | undefined;
    /** What gets undone, for people who cannot see where the button is. */
    what: string;
    onclick: () => void;
  };

  let { at, last, what, onclick }: Props = $props();
</script>

{#if at === last}
  <button type="button" aria-label="Undo the change to {what}" {onclick}>
    <Icon name="undo" size={14} />Undo
  </button>
{/if}

<style>
  button {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 5px;
    min-height: 28px;
    padding: 0 9px 0 7px;
    background: var(--knob);
    box-shadow: var(--low);
    animation: come 0.3s var(--ease);
    border-radius: var(--r);
    color: var(--onknob);
    font: 600 13px/1 var(--ui);
  }
  button:hover {
    background: var(--knob-over);
  }
  @media (max-width: 640px) {
    button {
      min-height: 44px;
    }
  }
</style>
