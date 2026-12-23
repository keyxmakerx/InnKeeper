<script lang="ts">
  import OptionCards from "../../ui/OptionCards.svelte";
  import Switch from "../../ui/Switch.svelte";
  import { detail } from "./detail.svelte";
  import type { MapPage } from "./page.svelte";

  let { page }: { page: MapPage } = $props();
</script>

<!-- Flat or in 3D belongs to each map. How much detail belongs to the device. -->
<OptionCards
  label="How the map is drawn"
  options={[
    { value: "drawn", label: "Drawn", about: "Flat, seen from above." },
    { value: "raised", label: "3D", about: "The same map with height. Two fingers turn it." },
  ]}
  bind:value={() => (page.drawnAs === "raised" ? "raised" : "drawn"), (look) => page.setLook(look)}
/>
{#if page.drawnAs === "raised"}
  <Switch
    label="More detail"
    hint="Roofs, windows and trunks. Only on this device. An older phone may be quicker without."
    bind:checked={detail.more}
  />
{/if}
