<script lang="ts">
  import OptionCards from "../../ui/OptionCards.svelte";
  import Switch from "../../ui/Switch.svelte";
  import { detail } from "./detail.svelte";
  import PictureUnder from "./PictureUnder.svelte";
  import type { MapPage } from "./page.svelte";

  type Props = { page: MapPage; /** A picture was laid under it just now. */ onlaid: () => void };
  let { page, onlaid }: Props = $props();

  /** The picture stays with whoever began the story, so for everybody else it is drawn. */
  const isGuest = $derived(page.others?.guest ?? false);
  const look = $derived(isGuest && page.drawnAs === "painted" ? "drawn" : page.drawnAs);
</script>

<!-- Flat, in 3D or on a picture belongs to each map. How much detail belongs to the device. -->
<OptionCards
  label="How the map is drawn"
  options={[
    { value: "drawn", label: "Drawn", about: "Flat, seen from above." },
    { value: "raised", label: "3D", about: "The same map with height. Two fingers turn it." },
    ...(isGuest ? [] : [{ value: "painted" as const, label: "Picture", about: "A picture lies under the places." }]),
  ]}
  bind:value={() => look, (look) => page.setLook(look)}
/>
{#if look === "raised"}
  <Switch
    label="More detail"
    hint="Roofs, windows and trunks. Only on this device. An older phone may be quicker without."
    bind:checked={detail.more}
  />
{:else if look === "painted"}
  <PictureUnder {page} {onlaid} />
{/if}
