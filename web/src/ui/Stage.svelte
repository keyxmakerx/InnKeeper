<script lang="ts">
  import type { Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import type { Speaker } from "./cast";
  import Doorway from "./Doorway.svelte";
  import StoryTop from "./StoryTop.svelte";
  import { voiceClass } from "./theme";

  type Props = {
    title: string;
    back: { label: string; href: string };
    /** The scene's picture. */
    src?: string;
    stamp?: Snippet;
    menu?: Snippet;
    /** Who is in the scene, the narrator aside. */
    cast: readonly Speaker[];
    /** Who is speaking. They stand in front. */
    lit?: string;
    /** Who the person asked to answer next. */
    called?: string;
    oncall: (id: string) => void;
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
    called,
    oncall,
    onmore,
    children,
    write,
  }: Props = $props();

  const phone = new MediaQuery("max-width: 640px");
  // Those who speak or were asked to always have a place.
  const shown = $derived.by(() => {
    const room = phone.current ? 5 : 8;
    const first = cast.filter(({ id }) => id === lit || id === called);
    const rest = cast.filter((one) => !first.includes(one)).slice(0, Math.max(0, room - first.length));
    return cast.filter((one) => first.includes(one) || rest.includes(one));
  });
</script>

<div class="stage">
  {#if src}<img class="scene" {src} alt="" />{/if}
  <div class="col">
    <StoryTop {title} {back} {stamp} {menu} />
    <ul aria-label="In the scene">
      {#each shown as who (who.id)}
        <li class={[voiceClass(who.accent ?? "gray"), { lit: who.id === lit }]}>
          <button
            type="button"
            aria-pressed={who.id === called}
            aria-label="{who.name} answers next"
            title="{who.name} answers next"
            onclick={() => oncall(who.id)}><Doorway {who} /></button
          >
        </li>
      {/each}
      {#if cast.length > shown.length && onmore}
        <li class="more">
          <button type="button" aria-label="Show all {cast.length} in the scene" onclick={onmore}>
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
    padding-top: 10px;
  }
  li {
    position: relative;
    flex: 0 1 150px;
    min-width: 0;
    height: min(190px, 100%);
    margin: 0 -8px;
    font-size: 26px;
  }
  li button {
    display: block;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border-radius: 200px 200px 0 0;
    transition: filter 0.2s;
  }
  li:not(.lit) button:not([aria-pressed="true"]) {
    filter: brightness(0.5);
  }
  li:not(.lit) button:is(:hover, :focus-visible) {
    filter: brightness(0.85);
  }
  .lit {
    z-index: 1;
    flex: 0 0 230px;
    height: min(300px, 100%);
    font-size: 48px;
  }
  .lit button {
    border: 4px solid var(--voice);
    border-bottom: 0;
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
  .more {
    flex: none;
    align-self: center;
    height: auto;
    margin: 0 0 0 14px;
    font: 700 15px var(--ui);
  }
  .more button {
    width: 48px;
    height: 44px;
    border-radius: var(--r);
    background: #1a0a10d0;
    color: #fff;
  }
  .write {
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
      flex-basis: 180px;
      height: min(236px, 100%);
    }
    .write {
      width: auto;
      margin: 6px 8px calc(8px + env(safe-area-inset-bottom));
    }
  }
</style>
