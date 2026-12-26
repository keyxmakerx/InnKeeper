<script lang="ts">
  import { onDestroy, type Snippet, tick, untrack } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import Dot from "./Dot.svelte";
  import Icon from "./Icon.svelte";
  import { dissolve } from "./motion";
  import { Slide } from "./slide.svelte";

  type Props = {
    title: string;
    back: { label: string; href: string };
    /** Something is worth a look, in words. Shown as a soft dot on the way out. */
    dot?: string;
    /** The scene's picture. */
    src?: string;
    /** `Company`, in the scene. Leave out where `people` has them. */
    company?: Snippet;
    /** A `Stamp`, unless it is hidden. */
    stamp?: Snippet;
    /** At the end of the line at the top. */
    menu?: Snippet;
    /** `People`, in the scene beside the story. Leave out where there is no room for it. */
    people?: Snippet;
    /** A `StoryLog`. */
    children: Snippet;
    /** `Answers`, and what stands above them. */
    write: Snippet;
    /** A `PlayBar`. */
    bar: Snippet;
    /** The box and the bar stay, such as while something is written in it, or by an AI. */
    stays?: boolean;
    /** Lets the story go on, also while they are away. */
    onplay?: () => void;
  };

  let { title, back, dot, src, company, stamp, menu, people, children, write, bar, stays = false, onplay }: Props = $props();

  const phone = new MediaQuery("max-width: 640px");
  let view: HTMLElement;
  let say: HTMLElement;
  let foot: HTMLElement;
  const finger = new MediaQuery("(hover: none) and (pointer: coarse)");
  /** A phone can put its keyboard away and leave the box the focus. Then nobody writes. */
  const hasKeyboard = () => !finger.current || (visualViewport?.height ?? innerHeight) < screen.height * 0.72;
  const isWriting = () =>
    foot.contains(document.activeElement) && document.activeElement instanceof HTMLTextAreaElement && hasKeyboard();
  const slide = new Slide(
    () => ({ view, box: say.querySelector<HTMLElement>(".log") }),
    () => phone.current && !stays && !isWriting(),
  );
  onDestroy(() => slide.close());
  $effect(() => {
    if (stays || !phone.current) untrack(() => slide.comeBack());
  });

  /** Where a finger took hold of what is left of the bar. */
  let held: number | undefined;
  async function pull(event: MouseEvent) {
    slide.comeBack();
    // The button goes away. A finger wants no keyboard on the screen by this.
    if (event.detail > 0) return;
    await tick();
    foot.querySelector<HTMLElement>("textarea")?.focus();
  }
</script>

<!-- Playing a story. On a phone the picture stands over the lines, or behind them when
     they are cards. On a computer the story is a column over the right of the picture.
     It is the same in every look: `looks/playing.css` has what differs. -->
<div class={["room", { away: slide.isAway }]}>
  <div class={["view", { unlit: !src }]} bind:this={view}>
    {#if src}
      {#key src}<div class="pic melts" out:dissolve={{ duration: 600 }}><img {src} alt="" /></div>{/key}
    {/if}
    {@render company?.()}
  </div>
  <div class="col">
    <header class="top">
      <a class="out" href={back.href} aria-label={dot ? `${back.label}. ${dot}` : back.label} title={back.label}>
        <Icon name="down" size={24} />{#if dot}<Dot />{/if}
      </a>
      <div class="name">
        <h1>{title}</h1>
        {#if stamp}<div class="where">{@render stamp()}</div>{/if}
      </div>
      <div class="menu">{@render menu?.()}</div>
    </header>
    <div
      class="say"
      role="none"
      bind:this={say}
      onwheelcapture={slide.moves}
      ontouchstartcapture={slide.moves}
      ontouchendcapture={slide.lets}
      ontouchcancelcapture={slide.lets}
      onkeydowncapture={slide.moves}
      onscrollcapture={slide.moved}
    >
      {@render children()}
    </div>
    <div class="foot" bind:this={foot}>
      {#if slide.isAway}
        <div class="handle">
          <button
            type="button"
            class="pull"
            onclick={pull}
            onpointerdown={({ clientY }) => (held = clientY)}
            onpointermove={({ clientY }) => {
              if (held === undefined || held - clientY < 12) return;
              held = undefined;
              slide.comeBack();
            }}
            onpointerup={() => (held = undefined)}
            onpointercancel={() => (held = undefined)}><i></i>Swipe up to write</button
          >
          {#if onplay}
            <button type="button" class="play" aria-label="Let them talk" onclick={onplay}><Icon name="play" size={20} /></button>
          {/if}
        </div>
      {/if}
      <div class="tray" inert={slide.isAway}>
        <div class="in">
          <div class="write">{@render write()}</div>
          {@render bar()}
        </div>
      </div>
    </div>
  </div>
  {#if people}<section class="people" aria-label="Here now">{@render people()}</section>{/if}
</div>

<style>
  .room {
    position: relative;
    isolation: isolate;
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: clip;
    background: var(--bg);
  }
  .view {
    position: relative;
    flex: 1 0 30%;
    min-height: 0;
  }
  .pic {
    position: absolute;
    inset: 0;
    overflow: hidden;
    animation: fade 0.6s ease-out;
  }
  img {
    width: 100%;
    height: 100%;
    object-position: 50% 60%;
  }
  .col {
    display: contents;
  }
  .top {
    position: absolute;
    inset: 0 0 auto;
    z-index: 3;
    display: flex;
    align-items: flex-start;
    gap: 2px;
    padding: var(--top-pad, 6px 6px 22px);
    background: var(--top);
    color: var(--ontop);
  }
  .out,
  .top :global(.menu button) {
    position: relative;
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    color: inherit;
  }
  .out {
    --dot-top: 7px;
    --dot-right: 4px;
  }
  /* It can stand on a picture, where the page's own colour is lost. */
  .top :global(:is(a, button):focus-visible) {
    outline-color: currentColor;
    outline-offset: -3px;
  }
  .top :global(.menu button:hover) {
    background: #80808040;
  }
  .menu {
    display: flex;
  }
  .name {
    flex: 1;
    min-width: 0;
    padding: 5px 4px 0;
  }
  h1 {
    overflow: hidden;
    font-size: var(--top-size, 18.5px);
    line-height: 1.15;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* A finger gets more height than the words have. */
  .where {
    position: relative;
    height: 20px;
  }
  .where :global(.stamp) {
    position: relative;
    flex-wrap: nowrap;
    color: inherit;
    font-size: 13.5px;
    font-weight: 500;
    text-shadow: none;
    white-space: nowrap;
  }
  /* When first, and where in what room is left. The words say which is which. */
  .where :global(.stamp svg:first-child) {
    display: none;
  }
  .where :global(.two .stamp:first-child:not(:only-child)) {
    flex: none;
    max-width: 45%;
  }
  .where > :global(*) {
    position: absolute;
    top: 50%;
    left: 0;
    translate: 0 -50%;
  }
  .say {
    position: relative;
    z-index: 1;
    display: flex;
    flex: 0 1 auto;
    flex-direction: column;
    min-height: 0;
  }
  .say :global(.log) {
    padding: 8px 20px 10px;
  }
  .foot {
    position: relative;
    z-index: 2;
  }
  .write {
    margin: 0 12px;
  }
  .tray {
    display: grid;
    grid-template-rows: 1fr;
    grid-template-columns: minmax(0, 1fr);
    transition: grid-template-rows 0.24s var(--ease);
  }
  .in {
    min-height: 0;
  }
  .away .tray {
    grid-template-rows: 0fr;
  }
  .away .in {
    overflow: hidden;
  }
  /* There is no room for them on what is left of the picture. */
  .away .view > :global(.company) {
    visibility: hidden;
  }
  .handle {
    display: flex;
    align-items: center;
    padding: 0 8px env(safe-area-inset-bottom);
    border-top: 1px solid var(--line);
    background: var(--panel);
    animation: fade var(--calm) ease-out;
  }
  .pull {
    display: grid;
    flex: 1;
    justify-items: center;
    align-content: center;
    gap: 7px;
    min-height: 52px;
    padding-left: 44px;
    color: var(--mut);
    font-size: 14px;
    font-weight: 600;
    touch-action: none;
  }
  .pull:only-child {
    padding: 0;
  }
  .pull i {
    width: 38px;
    height: 4px;
    border-radius: 2px;
    background: var(--edge);
  }
  .play {
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: var(--r-round);
    background: var(--fill);
    color: var(--onfill);
  }

  @media (max-width: 640px) {
    :global(:root[data-lines="cards"]) .room {
      justify-content: flex-end;
      & .view {
        position: absolute;
        inset: 0;
      }
      & .pic {
        mask: none !important;
      }
      & .say {
        margin-top: 124px;
      }
      & .say :global(.log) {
        padding-inline: 12px;
      }
      /* Small words need a ground of their own over a picture. */
      & .foot {
        padding-top: 14px;
        background: linear-gradient(#0000, var(--bg) 30px);
      }
    }
    .people {
      display: none;
    }
  }
  /* With the keyboard on screen the words come first. */
  @media (max-width: 640px) and (max-height: 520px) {
    .view {
      flex-basis: 62px;
    }
  }

  /* A phone's own keyboard is up, and leaves room for little else. */
  @media (max-width: 640px) and (max-height: 520px) and (pointer: coarse) {
    .foot:has(:global(.way.write :focus)) :global(:is(.playbar, .answers .row)) {
      display: none;
    }
  }

  @media (min-width: 641px) {
    .view {
      position: absolute;
      inset: 0 calc(var(--col) - 30px) 0 0;
    }
    .room {
      --col: min(470px, 72%);
    }
    .pic {
      mask: none !important;
    }
    .col {
      position: relative;
      z-index: 1;
      display: flex;
      flex-direction: column;
      width: var(--col);
      height: 100%;
      margin-left: auto;
      background: var(--column, var(--bg));
    }
    .top {
      position: relative;
      padding-bottom: 6px;
      background: var(--top-wide, none);
      color: var(--ontop-wide, var(--ink));
    }
    .say {
      flex: 1;
    }
    /* A short story stands at the bottom, above what comes next. */
    .say :global(.log) {
      display: flex;
      flex-direction: column;
    }
    .say :global(.log > .column) {
      width: 100%;
      margin-top: auto;
    }
    .people {
      position: absolute;
      bottom: 24px;
      left: 24px;
      z-index: 1;
      width: min(370px, 100% - var(--col) - 48px);
      max-height: calc(100% - 48px);
      padding: 14px 16px;
      overflow-y: auto;
      border-radius: var(--r-big);
      background: var(--panel);
      scrollbar-width: thin;
    }
  }
</style>
