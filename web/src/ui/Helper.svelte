<script lang="ts">
  import { type Snippet, tick } from "svelte";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";

  type Props = {
    open?: boolean;
    /** What the assistant is called. */
    title: string;
    /** No button of its own: the page has one, such as in the message box. */
    unseen?: boolean;
    /** The page shows no navigation on a phone, so the button is a round one in
        the corner there. */
    lone?: boolean;
    children: Snippet;
    /** Stays put at the bottom, such as the box to write in. */
    foot?: Snippet;
  };

  let { open = $bindable(false), title, unseen = false, lone = false, children, foot }: Props = $props();

  const id = $props.id();
  // Matches the width below which Frame puts its navigation at the bottom.
  const phone = "(max-width: 640px)";
  const FAR = 60;

  let panel: HTMLDialogElement;
  let opener = $state<HTMLButtonElement>();
  let start: number | undefined;
  let dragged = false;

  // On a phone it covers the page, so the page behind it is out of reach. On a
  // computer the page stays usable beside it.
  $effect(() => {
    if (open && !panel.open) {
      if (matchMedia(phone).matches) panel.showModal();
      else panel.show();
    } else if (!open && panel.open) panel.close();
  });

  // The browser tells a moment after closing. By then it may be open again.
  async function closed() {
    if (panel.open) return;
    open = false;
    panel.style.translate = "";
    await tick();
    if (document.activeElement === document.body) opener?.focus();
  }

  function down(event: PointerEvent) {
    start = event.clientY;
    dragged = false;
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
  }

  function pull(event: PointerEvent) {
    if (start !== undefined && start - event.clientY > 24) {
      start = undefined;
      dragged = true;
      open = true;
    }
  }

  function push(event: PointerEvent) {
    if (start === undefined) return;
    panel.style.translate = `0 ${Math.max(0, event.clientY - start)}px`;
  }

  function drop(event: PointerEvent) {
    if (start !== undefined && event.type === "pointerup" && event.clientY - start > FAR) open = false;
    else panel.style.translate = "";
    start = undefined;
  }
</script>

{#if !unseen}
  <button
    bind:this={opener}
    type="button"
    class={["opener", { lone }]}
    aria-expanded={open}
    aria-controls="{id}-panel"
    aria-label="Ask {title}"
    onpointerdown={down}
    onpointermove={pull}
    onpointerup={() => (start = undefined)}
    onpointercancel={() => (start = undefined)}
    onclick={() => {
      // The end of a pull is also a click.
      if (!dragged) open = !open;
      dragged = false;
    }}
  >
    <Icon name="lamp" size={20} />
    <span class="word">{title}</span>
  </button>
{/if}

<dialog
  bind:this={panel}
  class={{ above: unseen }}
  id="{id}-panel"
  aria-labelledby="{id}-title"
  onclose={(event) => {
    if (event.target === panel) closed();
  }}
  onpointerdown={(event) => {
    if (event.target === panel) open = false;
  }}
  onkeydown={(event) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      open = false;
    }
  }}
>
  <div class="inside">
    <!-- Dragging is a shortcut. The close button does the same. -->
    <div
      class="handle"
      role="presentation"
      onpointerdown={down}
      onpointermove={push}
      onpointerup={drop}
      onpointercancel={drop}
    >
      <span class="grip"></span>
    </div>
    <div class="top">
      <h2 id="{id}-title"><Icon name="lamp" size={24} />{title}</h2>
      <IconButton icon="close" label="Close {title}" onclick={() => (open = false)} />
    </div>
    <!-- Text to read may hold nothing to press, so it takes focus to scroll. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="body" role="group" aria-labelledby="{id}-title" tabindex="0">{@render children()}</div>
    {#if foot}<div class="foot">{@render foot()}</div>{/if}
  </div>
</dialog>

<style>
  /* Stands in the navigation, in the gap that Frame leaves for it. */
  .opener {
    position: absolute;
    right: 22px;
    bottom: 20px;
    z-index: 3;
    display: flex;
    flex-direction: var(--item-way);
    align-items: center;
    justify-content: var(--item-put, start);
    gap: var(--item-gap);
    height: var(--item-high);
    padding: 0 var(--item-pad);
    border-radius: var(--r);
    color: var(--mut);
    font: 600 var(--item-size) / 1.15 var(--knob-font);
  }
  @supports (anchor-name: --keeper) {
    .opener:not(.lone) {
      position-anchor: --keeper;
      inset: anchor(top) anchor(right) auto anchor(left);
    }
  }
  @supports not (anchor-name: --keeper) {
    .opener {
      background: var(--panel);
      box-shadow: var(--high);
    }
  }
  .opener:hover {
    color: var(--ink);
  }
  .opener[aria-expanded="true"] {
    color: var(--acc);
  }
  .opener:focus-visible {
    outline-offset: -3px;
  }
  .handle {
    display: none;
  }
  .grip {
    display: block;
    width: 44px;
    height: 5px;
    margin: 0 auto;
    border-radius: min(var(--r), 3px);
    background: var(--mut);
  }

  dialog {
    position: absolute;
    inset: auto 18px 18px auto;
    z-index: 4;
    width: 400px;
    max-width: calc(100% - 36px);
    height: min(620px, calc(100% - 36px));
    max-height: none;
    margin: 0;
    padding: 0;
    overflow: hidden;
    border: 0;
    border-radius: var(--r-big);
    background: var(--drawer);
    box-shadow: var(--high), 0 0 0 1px var(--line);
    color: var(--ink);
  }
  dialog[open] {
    animation: rise 0.4s var(--ease);
  }
  dialog::backdrop {
    background: radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--night) 50%, #0000), color-mix(in srgb, var(--night) 85%, #0000) 85%);
    animation: dim 0.4s ease-out;
  }
  .inside {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 12px 8px 18px;
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 9px;
    color: var(--acc);
  }
  .body {
    /* What is in it can fill it, with 100cqh. */
    container-type: size;
    position: relative;
    flex: 1;
    padding: 4px 18px 16px;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
  }
  .body:focus-visible {
    outline-offset: -2px;
  }
  .foot {
    padding: 12px 18px;
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  @keyframes dim {
    from {
      opacity: 0;
    }
  }
  @keyframes rise {
    from {
      opacity: 0;
      translate: 0 40px;
    }
  }

  @media (min-width: 641px) {
    /* The page has its message box down there, with the button that opens this. */
    .above {
      bottom: 126px;
      height: min(620px, calc(100% - 144px));
    }
  }

  @media (max-width: 640px) {
    /* The one before the last in the row at the bottom. */
    .opener:not(.lone) {
      inset: auto 20% env(safe-area-inset-bottom) auto;
      width: 20%;
      touch-action: none;
    }
    .handle {
      display: block;
    }
    /* No navigation there, so it is a round one in the corner. */
    .lone,
    :global(.frame:has(> main .way-back)) > .opener {
      right: auto;
      bottom: calc(12px + env(safe-area-inset-bottom));
      left: 12px;
      width: 50px;
      height: 50px;
      border-radius: var(--r-round);
      background: var(--fill);
      box-shadow: 0 2px 14px #0005;
      color: var(--onfill);
      touch-action: none;
    }
    .lone:hover,
    :global(.frame:has(> main .way-back)) > .opener:hover {
      color: var(--onfill);
    }
    .lone .word,
    :global(.frame:has(> main .way-back)) > .opener .word {
      display: none;
    }
    /* In the line of the way back, so that it lies on nothing one reads. It goes up with
       the page. Whoever comes to it by keyboard finds it in the corner, always in sight. */
    @supports (anchor-name: --way-back) {
      :global(.frame:has(> main :is(a, button).way-back)) > .opener:not(.lone, :focus-visible) {
        position-anchor: --way-back;
        position-visibility: always;
        inset: anchor(top) 14px auto auto;
        width: 44px;
        height: 44px;
        box-shadow: none;
      }
    }
    .handle {
      padding: 12px 0 8px;
      touch-action: none;
    }
    dialog {
      position: fixed;
      inset: auto 0 0;
      width: 100%;
      max-width: none;
      height: 82dvh;
      border-radius: var(--r-big) var(--r-big) 0 0;
    }
    .top {
      padding-top: 0;
    }
    .foot {
      padding-bottom: calc(12px + env(safe-area-inset-bottom));
    }
  }
</style>
