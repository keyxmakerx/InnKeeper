<script lang="ts">
  import Icon from "../../ui/Icon.svelte";
  import Portrait from "../../ui/Portrait.svelte";
  import { voiceClass } from "../../ui/theme";
  import type { Other } from "./others.svelte";

  let { one }: { one: Pick<Other, "name" | "src" | "accent" | "sort"> } = $props();
</script>

<!-- Whoever a tie leads to, beside their name. -->
{#if one.sort === "people"}
  <Portrait name={one.name} src={one.src} accent={one.accent} size="small" />
{:else}
  <span class={voiceClass(one.accent)} aria-hidden="true"><Icon name={one.sort === "place" ? "house" : "book"} size={22} /></span>
{/if}

<style>
  span {
    display: grid;
    flex: none;
    place-items: center;
    width: 40px;
    height: 44px;
    border-radius: min(var(--r-face), 11px);
    background: var(--soft);
    color: var(--voice);
  }
</style>
