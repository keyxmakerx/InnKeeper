<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { Piece } from "../../../protocol/Piece";
  import { showPicture } from "../../../ui/picture";
  import { scenes } from "../../../ui/scenes";
  import { Models } from "../../ai/mine.svelte";
  import { address } from "../../shell/address";
  import type { Inside } from "../../shell/screens";
  import { describe } from "../../together/services";
  import { Shelf } from "../collection/shelf.svelte";
  import { Kinds } from "../kinds/kinds.svelte";
  import type { Around } from "../others.svelte";
  import { Pictures } from "../pictures.svelte";
  import { ScenePage } from "../scene.svelte";
  import { StoryPage } from "../story/page.svelte";
  import { Surprises } from "../story/surprises.svelte";
  import { Beyond } from "../beyond.svelte";
  import { isSurprise } from "../ties";
  import MindMap from "./MindMap.svelte";

  type Props = Inside & {
    /** A story, a scene, or somebody of the person's own. */
    of: string;
    middle?: string;
    /** It was opened while playing that story, and leads back there. */
    playing?: boolean;
  };
  let { data, of, middle, playing = false }: Props = $props();

  // The shell makes a new screen for another one.
  // svelte-ignore state_referenced_locally
  const pictures = new Pictures(data);
  // svelte-ignore state_referenced_locally
  const models = new Models(data);
  // svelte-ignore state_referenced_locally
  const shelf = new Shelf(data);
  // svelte-ignore state_referenced_locally
  const own = new Kinds(data);
  /** Nothing is changed here. The pages know best how everybody is in a story. */
  let page = $state.raw<StoryPage | ScenePage>();
  let phase = $state<"opening" | "open" | "gone">("opening");
  let closed = false;

  async function open() {
    const item = await data.get(of);
    if (closed) return;
    if (!item) return void (phase = "gone");
    if (item.collection === "chat") page = new StoryPage(data, of, (service) => describe(models, service));
    else if (item.collection === "scene") page = new ScenePage(data, of);
    await Promise.all([page?.open(), own.load(), item.collection === "chat" ? undefined : shelf.open()]);
    if (!closed) phase = page && page.state !== "open" ? "gone" : "open";
  }
  onMount(() => {
    open().catch((error: unknown) => {
      if (closed || data.problem === "closed") return;
      phase = "gone";
      throw error;
    });
  });
  onDestroy(() => {
    closed = true;
    page?.close();
    shelf.close();
    own.close();
    models.close();
    pictures.close();
  });

  // svelte-ignore state_referenced_locally
  const beyond = new Beyond(data, () => around.pieces);
  const front = $derived(page instanceof StoryPage ? page.story : page?.scene);
  // It belongs to the story or scene, so it keeps its colours.
  $effect(() => pictures.want(front?.picture ?? null));
  const cover = $derived(front && (front.picture ? pictures.get(front.picture) : scenes[0]!.src));
  $effect(() => {
    if (cover) void showPicture(cover, page instanceof StoryPage ? page.story?.colours : undefined);
  });
  onDestroy(() => void showPicture(undefined));

  const surprises = new Surprises(() => page?.lore ?? []);
  const around = $derived.by((): Around => {
    const kinds = page?.kinds ?? own.all;
    if (page instanceof StoryPage) {
      return {
        pieces: [...new Set([...page.cast.map(({ piece }) => piece), ...page.personas, ...page.lore])],
        kinds,
        pictures,
        yours: page.personas.map(({ id }) => id),
        ...(page.story && { player: page.story.playing }),
        covers: (id) => surprises.covers(id) || beyond.covers(id),
      };
    }
    const mine = page ? [...page.cast.map(({ piece }) => piece), ...page.lore] : [...shelf.characters, ...shelf.lore];
    return {
      pieces: [...mine, ...shelf.personas],
      kinds,
      pictures,
      yours: shelf.personas.map(({ id }) => id),
      covers: (id) => beyond.covers(id) || (page ? surprises.covers(id) : id !== middle && shelf.lore.some((one) => one.id === id && isSurprise(one))),
    };
  });
  const title = $derived(page && (front?.name || "this one"));
  const back = $derived(
    playing
      ? { label: "The story", href: address.play(of) }
      : page instanceof StoryPage
        ? { label: "The story’s page", href: address.write(of, middle) }
        : page
          ? { label: "The scene", href: address.change(of) }
          : { label: shelf.get<Piece>(of)?.name || "Back", href: address.change(of) },
  );
  const pageOf = (id: string) => (page instanceof StoryPage ? address.write(of, id) : address.change(id));
</script>

{#if phase === "opening"}
  <p class="unseen" role="status">Opening the mind map…</p>
{:else if phase === "open"}
  <MindMap {around} start={middle ?? (page ? undefined : of)} {title} {back} {pageOf} />
{:else}
  <div class="gone">
    <h1>Nothing here</h1>
    <p>This is not on this device, or it is gone.</p>
  </div>
{/if}

<style>
  .gone {
    display: grid;
    gap: 10px;
    padding: 40px 24px;
  }
</style>
