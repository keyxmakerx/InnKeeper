<script lang="ts">
  import { type Snippet, untrack } from "svelte";
  import IconButton from "./IconButton.svelte";
  import { dissolve } from "./motion";

  type Props = {
    open?: boolean;
    title: string;
    wide?: boolean;
    /** Along the right edge of the screen, as tall as it. */
    side?: boolean;
    /** With `side`: where there is room it stands at the left edge and dims nothing, so
     * that a story at the right can be read next to it. */
    beside?: boolean;
    /** False when the person has to answer, such as after a recovery code is
        shown. There is then no close button, so the actions must close it. */
    dismissable?: boolean;
    onclose?: () => void;
    children: Snippet;
    /** Buttons along the bottom, the main one last. */
    actions?: Snippet;
  };

  let {
    open = $bindable(false),
    title,
    wide = false,
    side = false,
    beside = false,
    dismissable = true,
    onclose,
    children,
    actions,
  }: Props = $props();

  const id = $props.id();
  const usable = "a[href], button, input, select, textarea, [tabindex]";
  let dialog: HTMLDialogElement;
  let body = $state<HTMLElement>();
  let shownAt = 0;

  // The browser's own dialog keeps focus inside, makes the page behind it
  // unreachable and puts focus back afterwards.
  $effect(() => {
    if (open && !dialog.open) show();
    else if (!open && dialog.open) untrack(close);
  });

  function show() {
    dialog.showModal();
    shownAt = performance.now();
    // Long text with nothing to press in it still has to scroll by keyboard.
    if (body && body.scrollHeight > body.clientHeight && !body.querySelector(usable)) {
      body.tabIndex = 0;
      body.focus();
    }
  }

  // `open` changes here and not in the browser's close event, which comes a
  // moment later. By then someone may have opened it again.
  function close() {
    open = false;
    dialog.close();
    onclose?.();
  }

  function closed() {
    if (!open || dialog.open) return;
    // Some browsers close it on a second Escape without asking the page.
    if (dismissable) close();
    else show();
  }

  function pressedOutside(event: PointerEvent) {
    // The second press of a double click on what opened the window is not meant for it.
    if (event.timeStamp - shownAt < 500) return;
    if (dismissable && event.target === dialog) close();
  }
</script>

<dialog
  bind:this={dialog}
  class={{ wide, side, beside }}
  aria-labelledby="{id}-title"
  oncancel={(event) => {
    if (event.target !== dialog) return;
    event.preventDefault();
    if (dismissable) close();
  }}
  onclose={(event) => {
    if (event.target === dialog) closed();
  }}
  onpointerdown={pressedOutside}
>
  {#if open}
    <!-- Stays while the dialog fades away. -->
    <div class="inside" out:dissolve={{ duration: 180 }}>
      <h2 id="{id}-title" class={{ room: dismissable }}>{title}</h2>
      <div class="body" bind:this={body}>{@render children()}</div>
      {#if actions}<div class="actions">{@render actions()}</div>{/if}
      <!-- Last, so that opening the dialog focuses its content and not this. -->
      {#if dismissable}
        <div class="close">
          <IconButton icon="close" label="Close" onclick={close} />
        </div>
      {/if}
    </div>
  {/if}
</dialog>

<style>
  dialog {
    width: min(460px, calc(100% - 32px));
    max-width: none;
    max-height: min(760px, calc(100dvh - 32px));
    padding: 0;
    overflow: hidden;
    border: 0;
    border-radius: var(--r-big);
    background: var(--drawer);
    color: var(--ink);
    box-shadow: var(--high);
    opacity: 0;
    translate: 0 14px;
    transition:
      opacity 0.18s,
      translate 0.18s,
      overlay 0.18s allow-discrete,
      display 0.18s allow-discrete;
  }
  dialog.wide {
    width: min(760px, calc(100% - 32px));
  }
  dialog[open] {
    display: flex;
    opacity: 1;
    translate: 0;
    animation: rise 0.36s var(--ease);
  }
  /* Darkest at the edges, so that what is behind it sinks away. */
  dialog::backdrop {
    background: radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--night) 50%, #0000), color-mix(in srgb, var(--night) 85%, #0000) 85%);
    opacity: 0;
    transition:
      opacity 0.18s,
      overlay 0.18s allow-discrete,
      display 0.18s allow-discrete;
  }
  dialog[open]::backdrop {
    opacity: 1;
    animation: dim 0.36s ease-out;
  }
  .inside {
    border-top: var(--slip) solid var(--ink);
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }
  h2 {
    padding: 20px 22px 12px;
    font-size: 24px;
  }
  .room {
    padding-right: 62px;
  }
  .body {
    position: relative;
    display: grid;
    /* No wider than the window, whatever is in it. A long row scrolls by itself. */
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    padding: 4px 22px 22px;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
  }
  .body:focus-visible {
    border-radius: var(--r-big);
    outline-offset: -3px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 10px;
    padding: 14px 22px;
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .close {
    position: absolute;
    top: 14px;
    right: 12px;
  }
  @keyframes rise {
    from {
      opacity: 0;
      translate: 0 28px;
    }
  }
  @keyframes lift {
    from {
      translate: 0 100%;
    }
  }
  @keyframes dim {
    from {
      opacity: 0;
    }
  }

  /* On a phone it comes up from the bottom, within reach of a thumb. */
  @media (max-width: 640px) {
    dialog,
    dialog.wide {
      width: 100%;
      max-height: calc(100dvh - 40px);
      margin-bottom: 0;
      border-radius: var(--r-big) var(--r-big) 0 0;
    }
    dialog:not(.side) {
      opacity: 1;
      translate: 0 100%;
      transition-duration: 0.24s;
    }
    dialog[open]:not(.side) {
      translate: 0;
      animation: lift 0.42s var(--ease);
    }
    .body {
      padding-inline: 16px;
    }
    h2 {
      padding: 18px 16px 10px;
    }
    .room {
      padding-right: 60px;
    }
    .actions {
      padding: 12px 16px calc(12px + env(safe-area-inset-bottom));
    }
    .actions > :global(*) {
      flex: 1 1 auto;
    }
  }
  dialog.side {
    width: min(372px, 90%);
    height: 100dvh;
    max-height: none;
    margin: 0 0 0 auto;
    border-radius: var(--r-big) 0 0 var(--r-big);
    translate: 40px 0;
  }
  dialog.side[open] {
    translate: 0;
    animation-name: slide;
  }
  .side .body {
    flex: 1;
    align-content: start;
  }
  @keyframes slide {
    from {
      opacity: 0;
      translate: 40px 0;
    }
  }
  @media (min-width: 900px) {
    dialog.side.beside {
      margin: 0 auto 0 0;
      border-radius: 0 var(--r-big) var(--r-big) 0;
      translate: -40px 0;
    }
    dialog.side.beside[open] {
      translate: 0;
      animation-name: slide-in;
    }
    dialog.beside::backdrop {
      background: none;
    }
  }
  @keyframes slide-in {
    from {
      opacity: 0;
      translate: -40px 0;
    }
  }
</style>
