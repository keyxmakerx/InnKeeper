<script lang="ts">
  import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
  import Button from "../../ui/Button.svelte";
  import LevelBadge from "../../ui/LevelBadge.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { toast } from "../../ui/toasts.svelte.ts";
  import { readable } from "../characters/filled-in";
  import Shown from "../characters/Shown.svelte";
  import { address } from "../shell/address";
  import { copyItem } from "./copy";
  import type { Library } from "./library.svelte";
  import { copyAndPlay, isPlayable, play, whyNotCopied } from "./play";

  type Props = {
    library: Library;
    /** A scene with a picture, which the reader's choices show. */
    entry: CatalogueEntry;
  };
  let { library, entry }: Props = $props();

  $effect(() => library.want(entry.picture));
  const src = $derived(library.picture(entry.picture));
  const taken = $derived(library.notes.taken.find(({ item }) => item === entry.id));
  let busy = $state<"play" | "keep">();
  let failed = $state("");

  async function take(what: "play" | "keep") {
    if (busy) return;
    if (what === "play" && taken) return play(taken.record);
    busy = what;
    failed = "";
    const { id } = entry;
    try {
      const item = await library.api.item(id);
      // It may have a higher level by now than the list had. Its own page asks first.
      if (!library.isShown(item.entry)) return void (location.hash = address.libraryItem(id));
      if (what === "play") await copyAndPlay(library, item);
      else {
        await copyItem(library.api, library.data, item);
        toast("It is in your collection.");
      }
    } catch (error) {
      failed = whyNotCopied(library, error);
    } finally {
      busy = undefined;
    }
  }
</script>

<!-- One scene, large, above the others. -->
<section class="comes" aria-labelledby="feature">
  <a class={["view", { unlit: !src }]} href={address.libraryItem(entry.id)} tabindex="-1" aria-hidden="true">
    {#if src}<img {src} alt="" />{/if}
    <span class="level"><LevelBadge level={entry.level} /></span>
  </a>
  <div class="words">
    <h2 id="feature"><a href={address.libraryItem(entry.id)}><Shown text={entry.name} /></a></h2>
    <p class="mut">by <Shown text={entry.creator.name} /></p>
    {#if entry.summary}<p class="line"><Shown text={readable(entry.summary, "")} /></p>{/if}
    <div class="row">
      {#if isPlayable(entry.kind)}
        <Button look="main" icon="play" busy={busy === "play"} disabled={busy === "keep"} onclick={() => take("play")}>Play</Button>
      {/if}
      {#if taken}<Button href={address.collection}>Open your collection</Button>
      {:else}<Button busy={busy === "keep"} disabled={busy === "play"} onclick={() => take("keep")}>Keep for later</Button>{/if}
    </div>
    {#if failed}<Notice look="problem">{failed}</Notice>{/if}
  </div>
</section>

<style>
  section {
    display: grid;
    grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr);
    align-items: center;
    gap: 24px;
  }
  .view {
    position: relative;
    display: block;
    height: 300px;
    overflow: hidden;
    border-radius: var(--r-big);
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .level {
    position: absolute;
    top: 10px;
    right: 10px;
  }
  .words {
    display: grid;
    justify-items: start;
    gap: 6px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  h2 {
    margin: 0;
    font-size: 30px;
    line-height: 1.1;
  }
  h2 a {
    color: inherit;
    text-decoration: none;
  }
  h2 a:hover {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  .mut {
    color: var(--mut);
    font-size: 14px;
  }
  .line {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 8px;
  }
  @media (max-width: 640px) {
    section {
      grid-template-columns: minmax(0, 1fr);
      gap: 12px;
    }
    .view {
      height: 200px;
    }
    h2 {
      font-size: 25px;
    }
  }
</style>
