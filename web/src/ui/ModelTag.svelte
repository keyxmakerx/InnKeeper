<script lang="ts">
  type Props = {
    model: string;
    /** Who runs on it. */
    who: string;
    /** Makes the tag a button that changes the model. */
    onclick?: () => void;
  };

  let { model, who, onclick }: Props = $props();
</script>

{#snippet tag()}<span class="tag keytag">{model}</span>{/snippet}

{#if onclick}
  <button type="button" aria-label="{model}. Change the model for {who}" {onclick}>{@render tag()}</button>
{:else}
  <span class="still"><span class="unseen">{who} uses{" "}</span>{@render tag()}</span>
{/if}

<style>
  button,
  .still {
    display: inline-flex;
    align-items: center;
    max-width: 100%;
    min-height: 30px;
  }
  .still {
    position: relative;
  }
  /* A key tag: pointed at one end, with a hole for the ring. */
  .tag {
    overflow: hidden;
    padding: 5px 9px 5px 21px;
    background: radial-gradient(circle at 12px 50%, var(--onbrass) 2.3px, #0000 2.8px) var(--brass);
    clip-path: polygon(8px 0, 100% 0, 100% 100%, 8px 100%, 0 50%);
    color: var(--onbrass);
    font: 600 13px/1.1 var(--ui);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button:hover .tag {
    background-color: color-mix(in srgb, var(--brass) 82%, white);
  }
  @media (max-width: 640px) {
    button {
      min-height: 40px;
    }
  }
</style>
