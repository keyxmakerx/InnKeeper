<script lang="ts">
  import { type Snippet, untrack } from "svelte";
  import IconButton from "./IconButton.svelte";

  type Props = {
    open?: boolean;
    title: string;
    wide?: boolean;
    /** Along the right edge of the screen, as tall as it. */
    side?: boolean;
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
    dismissable = true,
    onclose,
    children,
    actions,
  }: Props = $props();

  const id = $props.id();
  const usable = "a[href], button, input, select, textarea, [tabindex]";
  let dialog: HTMLDialogElement;
  let body = $state<HTMLElement>();

  // The browser's own dialog keeps focus inside, makes the page behind it
  // unreachable and puts focus back afterwards.
  $effect(() => {
    if (open && !dialog.open) show();
    else if (!open && dialog.open) untrack(close);
  });

  function show() {
    dialog.showModal();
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
    if (dismissable && event.target === dialog) close();
  }
</script>

<dialog
  bind:this={dialog}
  class={{ wide, side }}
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
    <div class="inside">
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
    border-radius: 10px;
    background: var(--drawer);
    color: var(--ink);
    box-shadow: 0 18px 50px #000a;
  }
  dialog.wide {
    width: min(760px, calc(100% - 32px));
  }
  dialog[open] {
    display: flex;
    animation: rise 0.2s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  dialog::backdrop {
    background: #0009;
  }
  .inside {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }
  h2 {
    padding: 20px 22px 12px;
    font-size: 27px;
  }
  .room {
    padding-right: 62px;
  }
  .body {
    position: relative;
    display: grid;
    gap: 16px;
    padding: 4px 22px 22px;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
  }
  .body:focus-visible {
    outline-offset: -2px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 10px;
    padding: 14px 22px;
    border-top: 1px solid var(--line);
  }
  .close {
    position: absolute;
    top: 14px;
    right: 12px;
  }
  @keyframes rise {
    from {
      opacity: 0;
      translate: 0 24px;
    }
  }

  /* On a phone it comes up from the bottom, within reach of a thumb. */
  @media (max-width: 640px) {
    dialog,
    dialog.wide {
      width: 100%;
      max-height: calc(100dvh - 40px);
      margin-bottom: 0;
      border-radius: 14px 14px 0 0;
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
    border-radius: 0;
  }
  dialog.side[open] {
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
</style>
