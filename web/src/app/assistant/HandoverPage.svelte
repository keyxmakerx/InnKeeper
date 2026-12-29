<script lang="ts">
  import { untrack } from "svelte";
  import WhoMayReadDialog from "../chat/WhoMayRead.svelte";
  import type { WhoMayRead } from "../chat/whoreads.svelte";
  import type { Handover } from "./handover.svelte";
  import StartPage from "./start/StartPage.svelte";

  type Props = {
    handover: Handover;
    asks: WhoMayRead;
    /** Keeper asks something in its window, which has to be in reach. */
    away: boolean;
  };
  let { handover, asks, away }: Props = $props();

  let dialog: HTMLDialogElement;
  const story = $derived(away ? undefined : handover.story);
  const isOpen = $derived(story !== undefined);
  // It lies over the page that is open, so nothing that was typed there is lost.
  $effect(() => {
    if (isOpen && !dialog.open) dialog.showModal();
    else if (!isOpen && dialog.open) untrack(() => dialog.close());
  });
</script>

<dialog
  bind:this={dialog}
  aria-label="A new story"
  oncancel={(event) => {
    if (event.target !== dialog) return;
    event.preventDefault();
    handover.hide();
  }}
  onclose={(event) => {
    // Some browsers close it on a second Escape without asking the page.
    if (event.target === dialog && isOpen) handover.hide();
  }}
>
  {#if story}<StartPage {story} {...handover.presses} />{/if}
</dialog>
<WhoMayReadDialog {asks} />

<style>
  dialog {
    position: fixed;
    inset: 0;
    width: 100%;
    max-width: none;
    height: 100svh;
    max-height: none;
    margin: 0;
    padding: 0;
    overflow: hidden;
    border: 0;
    background: var(--bg);
    color: var(--ink);
  }
</style>
