<script lang="ts">
  import Switch from "../../ui/Switch.svelte";

  let { checked = $bindable() }: { checked: boolean } = $props();
</script>

<Switch
  look="box"
  label="Explicit stories are allowed"
  hint="People see this where they pick a model. Nothing is blocked without it. Check the service’s own rules. A program you run yourself has none."
  bind:checked
/>
