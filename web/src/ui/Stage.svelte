<script lang="ts">
  import type { Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import type { Speaker } from "./cast";
  import Doorway from "./Doorway.svelte";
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
</script>

<div class="stage">
  {#if src}<img class="scene" {src} alt="" />{/if}
  <div class="col">
    <StoryTop {title} {back} {stamp} {menu} />
    <ul aria-label="In the scene">
      {#each shown as who (who.id)}
        <li class={[voiceClass(who.accent ?? "gray"), { lit: who.id === lit, soon: who.id === soon }]}>
          <button
            type="button"
            data-turn={order ? order.indexOf(who.id) + 1 || undefined : undefined}
            aria-pressed={who.id === called}
            aria-label="{who.name} answers next"
            title="{who.name} answers next"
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
    {@render children()}
    <div class="write">{@render write()}</div>
  </div>
</div>

<style>
  .stage {
    position: relative;
    height: 100%;
    overflow: clip;
    background: var(--wine);
  }
  .scene {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-position: 50% 45%;
  }
  .col {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    background: linear-gradient(#1a0a10c0, #1a0a1000 24%, #1a0a1000 40%, #1a0a10c0);
  }
  ul {
    display: flex;
    flex: 1;
    align-items: flex-end;
    justify-content: center;
    min-height: 0;
    padding: 10px 6px 0;
  }
  li {
    position: relative;
    flex: 0 1 150px;
    min-width: 0;
    height: min(190px, 100%);
    margin: 0 -8px;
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
    display: block;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border: 0 solid var(--voice);
    border-bottom: 0;
    border-radius: 200px 200px 0 0;
    transition:
      filter 0.45s ease,
      border-width 0.45s ease;
  }
  li:not(.lit, .more) button:not([aria-pressed="true"]) {
    filter: brightness(0.5);
  }
  li.soon:not(.lit) button:not([aria-pressed="true"]) {
    border-width: 3px 3px 0;
    filter: brightness(0.9);
  }
  li:not(.lit, .more) button:is(:hover, :focus-visible) {
    filter: brightness(0.85);
  }
  .lit {
    z-index: 1;
    flex: 0 0 230px;
    height: min(300px, 100%);
    font-size: 48px;
  }
  .lit button {
    border-width: 4px 4px 0;
    box-shadow: 0 8px 40px #000a;
  }
  [aria-pressed="true"] {
    box-shadow: inset 0 0 0 4px var(--lamplight);
    outline: 3px solid var(--lamplight);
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
    border-radius: 13px;
    background: #1a0a10e0;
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
    border-radius: var(--r);
    background: #1a0a10d0;
    color: #fff;
  }
  .write {
    /* Words beside the message box stand on the picture. */
    --about: #f3e4da;
    width: min(820px, 100% - 44px);
    margin: 10px auto 16px;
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
    .write {
      width: auto;
      margin: 6px 8px calc(8px + env(safe-area-inset-bottom));
    }
  }
</style>
