<script lang="ts">
  import { onMount } from "svelte";
  import Button from "../../ui/Button.svelte";

  type Props = { busy: boolean; onkeep: () => void; ondelete: () => void };
  let { busy, onkeep, ondelete }: Props = $props();

  // It comes where "Delete for good" was, and must not catch the second half of a double press.
  const REST = 1000;
  let resting = $state(true);
  onMount(() => {
    const timer = setTimeout(() => (resting = false), REST);
    return () => clearTimeout(timer);
  });
  const focus = (button: Element) => (button as HTMLElement).focus();
</script>

<Button onclick={onkeep} {@attach focus}>Keep it</Button>
<Button look="danger" {busy} disabled={resting} onclick={ondelete}>Delete it all the same</Button>
