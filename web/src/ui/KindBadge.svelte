<script lang="ts">
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons";
  import { type Accent, voiceClass } from "./theme";

  let { label, icon, accent }: { label: string; icon: IconName; accent: Accent } = $props();
</script>

<span class={["kind", voiceClass(accent)]}><Icon name={icon} size={16} />{label}</span>

<style>
  .kind {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 26px;
    color: var(--voice);
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
  }
</style>
