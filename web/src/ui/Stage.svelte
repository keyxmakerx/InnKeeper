<script lang="ts">
  import type { Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { asks, type Speaker } from "./cast";
  import Doorway from "./Doorway.svelte";
  import { dissolve } from "./motion";
  import { places } from "./places";
  import StoryTop from "./StoryTop.svelte";
  import { voiceClass } from "./theme";

  type Props = {
    title: string;
    back: { label: string; href: string };
    /** The scene's picture. */
    src?: string;
    stamp?: Snippet;
    menu?: Snippet;
    /** Who is in the scene. A narrator is not in the room: `Compose` has their button. */
    cast: readonly Speaker[];
    /** Who is speaking. They stand in front. */
    lit?: string;
    /** Who is about to speak. */
    soon?: string;
    /** Who the person asked to answer next. */
    called?: string;
    oncall: (id: string) => void;
    /** Who speaks when, turn by turn. */
    order?: readonly string[];
    /** Shows everyone, when more are here than fit. */
    onmore?: () => void;
    /** What was said, as a `Said`. */
    children: Snippet;
    /** A `Compose`. */
    write: Snippet;
  };

  let {
    title,
    back,
    src,
    stamp,
    menu,
    cast,
    lit,
    soon,
    called,
    oncall,
    order,
    onmore,
    children,
    write,
  }: Props = $props();

  const phone = new MediaQuery("max-width: 640px");
  // Remembered from one speaker to the next, so that nobody changes places.
  let seats: string[] = [];
  let spoke: string[] = [];
  const shown = $derived.by(() => {
    if (lit) spoke = [...spoke.filter((id) => id !== lit), lit];
    seats = places({
      seats,
      cast: cast.map(({ id }) => id),
      spoke,
      needed: [lit, soon, called].filter((id) => id !== undefined),
      // The button for the others takes a place on a phone.
      room: phone.current ? (cast.length > 5 ? 4 : 5) : 8,
    });
    return seats.map((id) => cast.find((who) => who.id === id)!);
  });
  /** Where the speaker stands, from -1 at the left to 1. The scene leans a little that way. */
  const lean = $derived.by(() => {
    const at = shown.findIndex(({ id }) => id === lit);
    return at < 0 || shown.length < 2 ? 0 : (2 * at) / (shown.length - 1) - 1;
  });
</script>

<div class="stage">
  <div class="scene" style:--lean={lean}>
    {#if src}{#key src}<img {src} alt="" out:dissolve={{ duration: 900 }} />{/key}{/if}
  </div>
  <div class="col">
    <StoryTop {title} {back} {stamp} {menu} />
    <ul aria-label="In the scene">
      {#each shown as who (who.id)}
        <li class={["framed", voiceClass(who.accent ?? "gray"), { called: who.id === called, lit: who.id === lit, soon: who.id === soon }]}>
          <button
            type="button"
            data-turn={order ? order.indexOf(who.id) + 1 || undefined : undefined}
            aria-pressed={who.id === called}
            aria-label={asks(who)}
            title={asks(who)}
            onclick={() => oncall(who.id)}><Doorway {who} /></button
          >
        </li>
      {/each}
      {#if cast.length > shown.length && onmore}
        <li class="more">
          <button type="button" aria-label="+{cast.length - shown.length}, show all {cast.length} in the scene" onclick={onmore}>
            +{cast.length - shown.length}
          </button>
        </li>
      {/if}
    </ul>
    <div class="ground">
      {@render children()}
      <div class="write">{@render write()}</div>
    </div>
  </div>
</div>

<style>
  .stage {
    position: relative;
    height: 100%;
    overflow: clip;
    container-type: inline-size;
    background: linear-gradient(100deg, var(--wine), var(--night) 60%);
  }
  /* The picture comes out of the wall at the side, and moves only when somebody
     else begins to speak. */
  .scene {
    position: absolute;
    inset: 0;
    scale: 1.05;
    translate: calc(var(--lean) * -1.7%) 0;
    transition: translate 1.6s cubic-bezier(0.25, 0.6, 0.2, 1);
    animation: settle 2.6s cubic-bezier(0.2, 0.6, 0.2, 1);
  }
  @keyframes settle {
    from {
      scale: 1.13;
    }
  }
  .scene img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-position: 50% 45%;
    animation: fade 0.9s ease-out;
  }
  .col {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    background:
      linear-gradient(90deg, var(--wine), #33101c00 56px),
      linear-gradient(color-mix(in srgb, var(--night) 75%, #0000), #0000 26%, #0000 46%, color-mix(in srgb, var(--night) 69%, #0000) 80%, color-mix(in srgb, var(--night) 85%, #0000));
  }
  ul {
    display: flex;
    flex: 1;
    align-items: flex-end;
    justify-content: center;
    min-height: 0;
    margin-bottom: 8px;
    padding: 10px 6px 0;
    /* They stand in front of the mist, whole. */
    position: relative;
    z-index: 1;
  }
  li {
    /* On a picture, so the light one of their colours */
    --rim: var(--voice-lit);
    --rim-of: 45%;
    flex: 0 1 150px;
    min-width: 0;
    height: min(190px, 100%);
    margin: 0 -6px;
    border-radius: var(--r-pic);
    font-size: 26px;
    /* The next speaker steps forward while the last one steps back. */
    transition:
      flex 0.45s ease,
      height 0.45s ease,
      font-size 0.45s ease,
      opacity 0.45s ease;
  }
  @starting-style {
    li {
      opacity: 0;
    }
  }
  li button {
    position: relative;
    display: block;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border-radius: inherit;
    transition: filter 0.45s ease;
  }
  li::after {
    transition: box-shadow 0.45s ease;
  }
  /* The speaker's light on the wall behind them. */
  li:not(.more)::before {
    content: "";
    position: absolute;
    inset: -9% -20% 0;
    background: radial-gradient(50% 50% at 50% 50%, color-mix(in srgb, var(--voice) 24%, #0000), #0000);
    opacity: 0;
    transition: opacity 0.7s ease;
  }
  .lit:not(.more)::before {
    opacity: 1;
  }
  .soon:not(.lit, .more)::before {
    opacity: 0.5;
  }
  li:not(.lit, .more) button:not([aria-pressed="true"]) {
    filter: brightness(0.5);
  }
  li.soon:not(.lit) button:not([aria-pressed="true"]) {
    filter: brightness(0.9);
  }
  .soon:not(.lit) {
    --rim-of: 70%;
  }
  li:not(.lit, .more) button:is(:hover, :focus-visible) {
    filter: brightness(0.85);
  }
  .lit {
    --rim-of: 66%;
    --rim-wide: 2px;
    z-index: 1;
    flex: 0 0 230px;
    height: min(300px, 100%);
    font-size: 48px;
  }
  .called {
    --rim: var(--lamplight);
    --rim-of: 100%;
    --rim-wide: 3px;
  }
  li button:focus-visible {
    outline: 3px solid #fff;
    outline-offset: -3px;
  }
  [data-turn]::after {
    content: attr(data-turn);
    position: absolute;
    bottom: 6px;
    left: calc(50% - 13px);
    width: 26px;
    border-radius: var(--r);
    background: color-mix(in srgb, var(--night) 88%, #0000);
    color: #fff;
    font: 700 14px/26px var(--ui);
    text-align: center;
  }
  .more {
    flex: none;
    height: auto;
    margin: 0 8px 12px 16px;
    font: 700 15px var(--ui);
  }
  .more button {
    width: 48px;
    height: 44px;
    border: 0;
    border-radius: var(--r-pill);
    background: color-mix(in srgb, var(--night) 72%, #0000);
    color: #fff;
  }
  /* What is said and what is written stand on the same ground. It rises like
     mist out of the bottom of the scene, thins out well outside the words, and
     is solid wherever there are any. */
  .ground {
    /* From the words to the edge of the stage. */
    --far: max(30px, 50cqw - 410px);
    position: relative;
    isolation: isolate;
    width: min(820px, 100% - 60px);
    margin: 0 auto;
  }
  /* In a dark room it also thins out to the sides. Light mist would glow there
     like a lamp box, so it reaches from wall to wall. */
  .ground::before {
    --thin:
      light-dark(#000, #0000), light-dark(#000, #0001) calc(var(--far) * 0.2),
      light-dark(#000, #0004) calc(var(--far) * 0.45), light-dark(#000, #0009) calc(var(--far) * 0.7),
      #000 var(--far);
    content: "";
    position: absolute;
    z-index: -1;
    inset: -72px calc(-1 * var(--far)) -40px;
    background: var(--glass);
    mask-image:
      linear-gradient(#0000, #0001 14px, #0004 32px, #0009 48px, #000d 62px, #000 78px),
      linear-gradient(90deg, var(--thin)), linear-gradient(-90deg, var(--thin));
    mask-composite: intersect;
  }
  .write {
    margin: 4px 0 18px;
  }
  @media (max-width: 640px) {
    li {
      flex-basis: 74px;
      height: min(112px, 100%);
      margin: 0 -5px;
    }
    .lit {
      flex-basis: 160px;
      height: min(216px, 100%);
    }
    .more {
      margin-inline: 8px 6px;
    }
    .ground {
      --far: 8px;
      width: 100%;
    }
    .write {
      margin: 4px 10px calc(10px + env(safe-area-inset-bottom));
    }
  }
</style>
