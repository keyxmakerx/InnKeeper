<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Speaker } from "./cast";
  import Doorway from "./Doorway.svelte";
  import Dot from "./Dot.svelte";
  import Icon from "./Icon.svelte";
  import { dissolve } from "./motion";
  import { voiceClass } from "./theme";

  type Props = {
    title: string;
    back: { label: string; href: string };
    /** Something is worth a look, in words. Shown as a soft dot on the way out. */
    dot?: string;
    /** The scene's picture. */
    src?: string;
    /** Who spoke last. Their picture stands in the scene on a phone. */
    now?: Speaker;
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
  };

  let { title, back, dot, src, now, stamp, menu, people, children, write, bar }: Props = $props();
</script>

<!-- Playing a story. On a phone the picture stands over the lines, or behind them when
     they are cards. On a computer the story is a column over the right of the picture.
     It is the same in every look: `looks/playing.css` has what differs. -->
<div class="room">
  <div class={["view", { unlit: !src }]}>
    {#if src}
      {#key src}<div class="pic melts" out:dissolve={{ duration: 600 }}><img {src} alt="" /></div>{/key}
    {/if}
    {#if now?.src}
      {#key now.id}
        <div class={["face darkroom", voiceClass(now.accent ?? "gray")]}><Doorway who={now} /></div>
      {/key}
    {/if}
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
    <div class="say">{@render children()}</div>
    <div class="foot">
      <div class="write">{@render write()}</div>
      {@render bar()}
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
  .face {
    position: absolute;
    right: var(--face-right, 18px);
    bottom: var(--face-bottom, 30px);
    width: 88px;
    height: 108px;
    overflow: hidden;
    border-radius: var(--r-pic);
    animation: fade var(--calm) ease-out;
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
      & .face {
        display: none;
      }
      & .say {
        margin-top: 74px;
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
    .face {
      display: none;
    }
  }

  /* A phone's own keyboard is up, and leaves room for little else. */
  @media (max-width: 640px) and (max-height: 520px) and (pointer: coarse) {
    .foot:has(:global(.way.write :focus)) :global(:is(.playbar, .answers .way:not(.write))) {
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
    .face {
      display: none;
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
