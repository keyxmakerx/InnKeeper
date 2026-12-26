<script lang="ts">
  import type { Snippet } from "svelte";
  import { asks, type Speaker } from "./cast";
  import Doorway from "./Doorway.svelte";
  import Icon from "./Icon.svelte";
  import ModelTag from "./ModelTag.svelte";
  import StoryTop from "./StoryTop.svelte";
  import { voiceClass } from "./theme";

  type Props = {
    title: string;
    back: { label: string; href: string };
    src?: string;
    stamp?: Snippet;
    menu?: Snippet;
    /** Who can speak, the narrator last. */
    cast: readonly Speaker[];
    lit?: string;
    called?: string;
    oncall: (id: string) => void;
    onmodel?: (id: string) => void;
    onbring: () => void;
    /** Goes back to `Stage`. */
    onscene: () => void;
    /** A `StoryLog`. */
    children: Snippet;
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
    onmodel,
    onbring,
    onscene,
    children,
    write,
  }: Props = $props();
</script>

<!-- The whole story as a page to read, with the scene kept small beside it. -->
<div class="read">
  <section class="room darkroom" aria-label="The scene">
    <div class="view">{#if src}<img {src} alt="" />{/if}</div>
    <div class="shade">
      <StoryTop {title} {back} {stamp} {menu} />
      <ul aria-label="In the scene">
        {#each cast as who (who.id)}
          <li class={[voiceClass(who.accent ?? "gray"), { lit: who.id === lit }]}>
            <button
              type="button"
              aria-pressed={who.id === called}
              aria-label={asks(who)}
              title={asks(who)}
              onclick={() => oncall(who.id)}
            >
              <span class="arch framed"><Doorway {who} /></span><span class="name">{who.name}</span>
            </button>
            {#if who.model}
              <span class="tag">
                <ModelTag
                  model={who.model}
                  who={who.name}
                  onclick={onmodel && (() => onmodel(who.id))}
                />
              </span>
            {/if}
          </li>
        {/each}
        <li>
          <button type="button" aria-label="Bring in someone" onclick={onbring}>
            <span class="arch add"><Icon name="add" /></span><span class="name">Bring in</span>
          </button>
        </li>
      </ul>
    </div>
  </section>
  <div class="page">
    {@render children()}
    <button type="button" class="scene" aria-label="Back to the scene" onclick={onscene}>
      <Icon name="back" size={16} /><span class="long">Back to the scene</span><span class="short"
        >Scene</span
      >
    </button>
    <div class="write">{@render write()}</div>
  </div>
</div>

<style>
  .read {
    display: grid;
    grid-template-columns: minmax(250px, 356px) minmax(0, 1fr);
    height: 100%;
  }
  /* Always dark, because names stand on the picture. */
  .room {
    position: relative;
    min-height: 0;
    color: #fff;
  }
  /* The scene fades into the page that is read. */
  .view {
    position: absolute;
    inset: 0 -26px 0 0;
    background: var(--wine);
    mask-image: linear-gradient(90deg, #000 calc(100% - 52px), #0000);
  }
  .view::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(color-mix(in srgb, var(--night) 85%, #0000), color-mix(in srgb, var(--night) 35%, #0000) 40%, color-mix(in srgb, var(--night) 90%, #0000));
  }
  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-position: 50% 60%;
  }
  .shade {
    --title: 28px;
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
    gap: 16px 6px;
    max-height: 70%;
    margin-top: auto;
    padding: 10px 14px 18px;
    overflow-y: auto;
    scrollbar-color: #ffffff50 transparent;
    scrollbar-width: thin;
  }
  li {
    min-width: 0;
    text-align: center;
  }
  li button {
    display: block;
    width: 100%;
  }
  .arch {
    --rim: var(--voice-lit);
    display: block;
    overflow: hidden;
    width: 76px;
    height: 86px;
    margin: 0 auto;
    border-radius: var(--r-face);
    font-size: 17px;
  }
  .add {
    display: grid;
    place-items: center;
    border: 1.5px solid #ffffff80;
    background: #0009;
    color: var(--lamplight);
  }
  li:not(.lit) button:not([aria-pressed="true"], :hover) .arch:not(.add) {
    filter: brightness(0.75);
  }
  [aria-pressed="true"] .arch {
    outline: 3px solid var(--lamplight);
    outline-offset: 2px;
  }
  .name {
    display: block;
    margin: 4px 0 1px;
    overflow: hidden;
    font-size: 13px;
    font-weight: 600;
    line-height: 1.25;
    text-overflow: ellipsis;
    text-shadow: 0 1px 4px #000;
  }
  [aria-pressed="true"] .name {
    color: var(--lamplight);
  }
  .page {
    position: relative;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .write {
    width: 100%;
    max-width: 704px;
    margin: 0 auto;
    padding: 0 22px 16px;
  }
  .scene {
    position: absolute;
    top: 10px;
    right: 16px;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 7px;
    min-height: 42px;
    padding: 0 15px 0 10px;
    border-radius: var(--r-pill);
    background: var(--ink);
    box-shadow: var(--low);
    color: var(--bg);
    font-size: 15px;
    font-weight: 600;
  }
  .scene:hover {
    background: color-mix(in srgb, var(--ink) 88%, var(--bg));
  }
  .short {
    display: none;
  }
  @media (max-width: 640px) {
    .read {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
    }
    .view {
      inset: 0 0 -18px;
      mask-image: linear-gradient(#000 calc(100% - 26px), #0000);
    }
    .shade :global(.stamp),
    .tag,
    .name,
    .long {
      display: none;
    }
    .short {
      display: inline;
    }
    /* Room at the end for the way back to the scene. */
    ul {
      display: flex;
      gap: 9px;
      max-height: none;
      margin: 0 112px 0 0;
      padding: 2px 4px 7px 14px;
      overflow: auto hidden;
      scrollbar-width: none;
    }
    li {
      flex: none;
    }
    li button {
      display: grid;
      place-items: end center;
      min-height: 44px;
    }
    .arch {
      width: 36px;
      height: 38px;
      font-size: 10px;
    }
    .scene {
      top: -50px;
      right: 10px;
      min-height: 44px;
      padding: 0 13px 0 8px;
      font-size: 14px;
    }
    .write {
      padding: 0 8px calc(8px + env(safe-area-inset-bottom));
    }
  }
</style>
