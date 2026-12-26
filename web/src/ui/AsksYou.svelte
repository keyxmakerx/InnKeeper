<script lang="ts">
  import Button from "./Button.svelte";
  import Portrait from "./Portrait.svelte";
  import type { Accent } from "./theme";

  type Props = {
    /** Who asked. */
    from: string;
    to: { name: string; src?: string; accent?: Accent };
    onanswer: () => void;
  };

  let { from, to, onanswer }: Props = $props();
</script>

<!-- Above the message box: somebody spoke to one of the person's own who stands by. -->
<div>
  <Portrait {...to} size="small" />
  <span role="status"><b>{from} asks {to.name}</b>, who is also yours.</span>
  <Button small look="main" onclick={onanswer}>Answer as {to.name}</Button>
</div>

<style>
  div {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 10px;
    padding: 6px 10px 6px 8px;
    border-radius: var(--r);
    background: var(--glass);
  }
  span {
    flex: 1;
    min-width: 0;
    line-height: 1.3;
  }
  div > :global(button) {
    flex: none;
    max-width: 50%;
  }
</style>
