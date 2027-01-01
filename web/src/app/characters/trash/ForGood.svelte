<script lang="ts">
  import Switch from "../../../ui/Switch.svelte";
  import { DAYS } from "./throwing";

  type Props = {
    checked: boolean;
    /** What goes is more than one thing. */
    many?: boolean;
    disabled?: boolean;
  };
  /** Where it goes, and the way to have it gone at once. */
  let { checked = $bindable(), many = false, disabled = false }: Props = $props();
</script>

<p role="status">
  {#if checked}This cannot be undone.
  {:else}{many ? "They go" : "It goes"} into the trash can. For {DAYS} days you can bring {many ? "them" : "it"} back from there.{/if}
</p>
<Switch look="box" label="Delete for good now" hint="Without the {DAYS} days in the trash can" {disabled} bind:checked />
