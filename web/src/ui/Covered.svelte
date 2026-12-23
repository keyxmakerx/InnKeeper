<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "./Button.svelte";
  import Icon from "./Icon.svelte";

  type Props = {
    /** Whom the person plays, who was not there. */
    persona: string;
    /** How many messages in a row are under it. More than one is one line, and says neither where nor who. */
    count?: number;
    open?: boolean;
    /** The message, or all of them, drawn only once it is opened. */
    children: Snippet;
  };

  let { persona, count = 1, open = $bindable(false), children }: Props = $props();
</script>

<!-- Something their persona did not see. This is for the suspense and not a lock, and it says so. -->
<div class={["covered", { open }]}>
  <div class="cloth">
    <Icon name="door" size={24} />
    <p>
      <b>{count > 1 ? `Elsewhere, ${count} messages` : `${persona} ${open ? "doesn’t know this" : "wasn’t there"}`}</b>
      <span>{open ? (count > 1 ? `${persona} doesn’t know this. Only you have read it.` : "Only you have read it.") : count > 1 ? `${persona} wasn’t there. It is covered for the suspense, not locked.` : "Something happened without you. It is covered for the suspense, not locked."}</span>
    </p>
    <Button small aria-expanded={open} onclick={() => (open = !open)}>{open ? "Cover it" : "Read it anyway"}</Button>
  </div>
  {#if open}<div class="in">{@render children()}</div>{/if}
</div>

<style>
  .covered {
    overflow: hidden;
    border-radius: var(--r-big);
    box-shadow: var(--low);
    background: var(--panel);
  }
  .cloth {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 13px;
    padding: 11px 14px;
    background: repeating-linear-gradient(90deg, var(--soft) 0 22px, color-mix(in srgb, var(--soft) 88%, var(--ink)) 34px, var(--soft) 46px);
    /* In the dark the cloth has the colour of a button. */
    --knob: light-dark(#fffdfc, #523943);
    --knob-over: light-dark(#f7ece6, #60444f);
  }
  .open .cloth {
    background: linear-gradient(var(--soft) 45%, #0000);
  }
  .cloth :global(svg) {
    flex: none;
  }
  p {
    flex: 1 1 200px;
    font-size: 15px;
    line-height: 1.4;
  }
  b {
    display: block;
    font: 700 19px/1.25 var(--head);
  }
  .in {
    display: grid;
    gap: 16px;
    padding: 12px 14px;
  }
</style>
