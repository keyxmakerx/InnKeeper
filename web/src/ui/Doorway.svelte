<script lang="ts">
  import type { Speaker } from "./cast";
  import Icon from "./Icon.svelte";

  let { who }: { who: Speaker } = $props();
</script>

<!-- A picture that fills whatever arch it is put in. The name stands beside it. -->
<!-- The initial is drawn by the style sheet, so that it is not read as part of a button's name. -->
<span
  class={{ narrator: who.narrator }}
  data-initial={who.src || who.narrator ? undefined : [...who.name.trim()][0]}
  aria-hidden="true"
>
  {#if who.src}<img src={who.src} alt="" decoding="async" />
  {:else if who.narrator}<Icon name="quill" size={22} />{/if}
</span>

<style>
  span {
    display: grid;
    place-items: center;
    width: 100%;
    height: 100%;
    /* It stands on a picture in light rooms too. */
    color-scheme: dark;
    background: color-mix(in srgb, var(--voice, var(--gray)) 30%, #1a0a10);
    color: var(--voice);
    font: 700 2em/1 var(--head);
  }
  [data-initial]::before {
    content: attr(data-initial);
  }
  .narrator {
    background: #0009;
    color: var(--lamplight);
  }
  img {
    width: 100%;
    height: 100%;
    object-position: 50% 0;
  }
</style>
