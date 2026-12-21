<script lang="ts">
  import { type IconName, icons } from "./icons";

  let { name, size = 18 }: { name: IconName; size?: number } = $props();
</script>

<!-- Always beside words or inside a labelled control, so it says nothing itself. -->
<svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
  <path d={icons[name]} />
</svg>

<style>
  svg {
    display: inline-block;
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
