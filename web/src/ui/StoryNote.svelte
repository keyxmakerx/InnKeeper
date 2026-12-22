<script lang="ts">
  type Props = {
    /** Such as "Marta came in from the kitchen." */
    text: string;
    action?: { label: string; onclick: () => void };
  };

  let { text, action }: Props = $props();
</script>

<!-- A quiet line between messages, about the story and not said by anyone. -->
<p>
  {text}
  {#if action}<button type="button" onclick={action.onclick}>{action.label}</button>{/if}
</p>

<style>
  p {
    color: var(--mut);
    font-size: 15px;
  }
  button {
    color: var(--acc);
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  @media (max-width: 640px) {
    button {
      min-height: 44px;
    }
  }
</style>
