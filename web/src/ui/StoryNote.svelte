<script lang="ts">
  type Action = { label: string; onclick: () => void };
  type Props = {
    /** Such as "Marta came in from the kitchen." */
    text: string;
    action?: Action;
    /** A second one, such as taking it back. */
    also?: Action;
  };

  let { text, action, also }: Props = $props();
</script>

<!-- A quiet line between messages, about the story and not said by anyone. -->
<p>
  {text}
  {#if action}<button type="button" onclick={action.onclick}>{action.label}</button>{/if}
  {#if also}<button type="button" onclick={also.onclick}>{also.label}</button>{/if}
</p>

<style>
  p {
    color: var(--mut);
    font-size: calc(var(--told-size) * 0.9);
  }
  button {
    margin-right: 10px;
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
