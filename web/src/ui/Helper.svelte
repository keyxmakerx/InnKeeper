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
    <span class="lamp"><Icon name="lamp" size={32} /></span>
    <span class="word">Ask</span>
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
  .opener {
    position: absolute;
    right: 22px;
    bottom: 20px;
    z-index: 3;
    display: grid;
    place-items: center;
    width: 58px;
    height: 58px;
    border-radius: 30px 30px 14px 14px;
    background: radial-gradient(circle at 50% 78%, color-mix(in srgb, var(--brass) 55%, #fff4d6), var(--brass) 68%);
    box-shadow: 0 8px 26px -6px #0008, 0 0 26px color-mix(in srgb, var(--brass) 38%, #0000);
    color: var(--onbrass);
  }
  /* The lamp burns a little brighter. */
  .opener:hover {
    box-shadow: 0 8px 26px -6px #0008, 0 0 40px 4px color-mix(in srgb, var(--brass) 62%, #0000);
  }
  .opener:active {
    scale: 0.96;
  }
  .word,
  .handle {
    display: none;
  }
  .lamp {
    display: grid;
  }
  .grip {
    display: block;
    width: 44px;
    height: 5px;
    margin: 0 auto;
    border-radius: 3px;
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
    border-radius: calc(var(--r-big) + 2px);
    background: var(--drawer);
    box-shadow: var(--high), 0 0 0 1px light-dark(#2b182014, #ffffff14);
    color: var(--ink);
  }
  dialog[open] {
    animation: rise 0.4s var(--ease);
  }
  dialog::backdrop {
    background: radial-gradient(circle at 50% 45%, #1a0a1080, #120509d9 85%);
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
    /* In the middle of the navigation, in the gap that Frame leaves. */
    .opener {
      right: auto;
      bottom: env(safe-area-inset-bottom);
      left: 40%;
      display: grid;
      align-content: end;
      justify-items: center;
      width: 20%;
      height: 70px;
      padding-bottom: 7px;
      background: none;
      box-shadow: none;
      color: var(--lamplight);
      touch-action: none;
    }
    .opener:hover {
      box-shadow: none;
    }
    .opener:focus-visible {
      outline-color: var(--lamplight);
      outline-offset: -3px;
    }
    .handle {
      display: block;
    }
    .lamp {
      place-items: center;
      width: 50px;
      height: 46px;
      border-radius: 30px 30px 14px 14px;
      background: radial-gradient(circle at 50% 78%, color-mix(in srgb, var(--brass) 55%, #fff4d6), var(--brass) 68%);
      box-shadow: 0 0 0 4px var(--wine), 0 -4px 26px 4px color-mix(in srgb, var(--brass) 34%, #0000);
      color: var(--onbrass);
    }
    .word {
      display: block;
      font-size: 13px;
      font-weight: 600;
      line-height: 1.2;
    }
    .lone {
      bottom: calc(12px + env(safe-area-inset-bottom));
      left: 12px;
      align-content: center;
      width: 50px;
      height: 50px;
      padding: 0;
    }
    .lone:focus-visible {
      outline-color: var(--acc);
      outline-offset: 3px;
    }
    .lone .lamp {
      height: 50px;
      box-shadow: 0 2px 14px #0005;
    }
    .lone .word {
      display: none;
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
      border-radius: 24px 24px 0 0;
    }
    .top {
      padding-top: 0;
    }
    .foot {
      padding-bottom: calc(12px + env(safe-area-inset-bottom));
    }
  }
</style>
