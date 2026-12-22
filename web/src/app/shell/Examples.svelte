<script lang="ts">
  import Notice from "../../ui/Notice.svelte";
  import SceneCard from "../../ui/SceneCard.svelte";
  import inn from "../../ui/scenes/inn.webp";
  import type { Kind } from "../../protocol/Kind";
  import type { Scene } from "../../protocol/Scene";
  import { copyExample, type Example, examples, MADE_BY } from "../characters/examples";
  import { recordsOf } from "../characters/records";
  import { address } from "./address";
  import bookshop from "./pictures/marrow-street.webp";
  import station from "./pictures/station-nine.webp";
  import type { Inside } from "./screens";

  let { data }: Inside = $props();

  const pictures: Record<string, string> = {
    "lantern-inn": inn,
    "station-nine": station,
    "marrow-street": bookshop,
  };
  let opening = $state<string>();
  let failed = $state(false);

  /**
   * Saves the cover with the copied scene. Without a connection the copy has
   * none. After `given` nothing is saved: the next page has the scene by then.
   */
  async function takeCover(scene: string, cover: string | undefined, given: AbortSignal) {
    if (!cover) return;
    try {
      // All of them are fetched, like the stories, so that the requests in a proxy's log do not
      // tell which one was opened. What is saved afterwards differs in size, as the copy does.
      const all = await Promise.all(
        Object.values(pictures).map(async (one) => [one, await (await fetch(one)).arrayBuffer()] as const),
      );
      const bytes = new Uint8Array(all.find(([one]) => one === cover)![1]);
      if (given.aborted) return;
      const picture = await data.savePicture(scene, bytes);
      const kept = await data.get<{ picture?: string | null }>(scene);
      if (given.aborted || kept?.state !== "open" || kept.content.picture) return;
      await data.save({ id: scene, collection: "scene", parent: null, content: { ...kept.content, picture } });
    } catch {
      // It can be chosen on the story's page.
    }
  }

  /** The copy from the last time, while everybody in it is still there. */
  async function copyOf({ name }: Example): Promise<string | undefined> {
    for (const scene of await data.list<Scene>("scene")) {
      if (scene.state !== "open") continue;
      const { creator, name: called, cast } = scene.content;
      if (creator !== MADE_BY || called !== name) continue;
      const people = await Promise.all(cast.map(({ piece }) => data.get(piece)));
      if (people.every((one) => one?.state === "open")) return scene.id;
    }
    return undefined;
  }

  /** Leads to the beginning of the person's own copy, and makes one if there is none. */
  async function open(example: Example) {
    if (opening) return;
    opening = example.id;
    failed = false;
    try {
      // All of them, so that a proxy's log does not tell which one was opened.
      await Promise.all(examples.map(({ load }) => load()));
      const before = await copyOf(example);
      if (before) {
        location.hash = address.begin(before);
        return;
      }
      const kinds = (await data.list<Kind>("kind")).flatMap((kind) =>
        kind.state === "open" ? [kind.content] : [],
      );
      const records = recordsOf(await copyExample(example, kinds));
      const ids = await data.saveAll(records);
      // The scene comes last.
      const scene = ids.at(-1)!;
      // Its cover goes along, so that the copy looks like what was picked. Worth a short wait.
      const wait = new AbortController();
      const waited = new Promise((resolve) => setTimeout(resolve, 4000));
      await Promise.race([takeCover(scene, pictures[example.id], wait.signal), waited]);
      wait.abort();
      location.hash = address.begin(scene);
    } catch {
      failed = true;
    } finally {
      opening = undefined;
    }
  }
</script>

{#if failed}
  <Notice look="problem">This story could not be opened. Check your connection and try again.</Notice>
{/if}
<ul>
  {#each examples as example (example.id)}
    <li aria-busy={opening === example.id}>
      <SceneCard
        title={example.name}
        line={opening === example.id ? "Opening…" : example.tags.join(", ")}
        src={pictures[example.id]}
        cast={example.cast.map((name) => ({ name }))}
        onclick={() => open(example)}
      />
      <p>{example.summary}</p>
    </li>
  {/each}
</ul>

<style>
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(270px, 100%), 1fr));
    gap: 30px 24px;
    margin: 8px 0 0;
    padding: 0;
    list-style: none;
  }
  li[aria-busy="true"] {
    opacity: 0.7;
  }
  p {
    margin-top: 6px;
  }
</style>
