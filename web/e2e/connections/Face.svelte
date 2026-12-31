<script lang="ts">
  import Icon from "../../src/ui/Icon.svelte";
  import Portrait from "../../src/ui/Portrait.svelte";
  import { voiceClass } from "../../src/ui/theme";
  import type { One } from "./town.svelte";
  let { one }: { one: One } = $props();
</script>
{#if one.place || one.thing}<span class={["place", voiceClass(one.accent)]}><Icon name={one.thing ? "book" : "house"} size={22} /></span>
{:else}<Portrait name={one.name} src={one.src} accent={one.accent} size="small" />{/if}
<style>
  .place { display: grid; flex: none; place-items: center; width: 40px; height: 44px; border-radius: min(var(--r-face), 11px); background: var(--soft); color: var(--voice); }
</style>
