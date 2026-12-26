<script lang="ts">
  import { onMount } from "svelte";
  import Notice from "../../ui/Notice.svelte";
  import Tile from "../../ui/Tile.svelte";
  import type { Kind } from "../../protocol/Kind";
  import type { Scene } from "../../protocol/Scene";
  import { copyExample, type Example, examples, MADE_BY } from "../characters/examples";
  import { faceOf } from "../characters/faces";
  import { type NewRecord, recordsOf } from "../characters/records";
  import { START } from "../library/catalogue";
  import { readNotes } from "../library/notes";
  import { address } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import { fetchAll } from "../fetch-all";
  import { coverOf } from "./painted";

  let { data }: Inside = $props();

  const facesOf = ({ cast }: Example) => cast.map(({ face }) => (face ? faceOf(face) : undefined));
  const pictures = [
    ...new Set(examples.flatMap((one) => [coverOf(one.id), ...facesOf(one).filter((url) => url !== undefined)])),
  ];

  /** Until the person's choice is known, nothing for adults is shown. */
  let seen = $state(START);
  const offered = $derived(examples.filter(({ level }) => !level || seen[level]));
  onMount(() => {
    // Everybody's browser asks for all of them. Otherwise a proxy's log would tell who turned
    // on what is for adults. A browser asks first for what it shows, so that is shown once all
    // have arrived: the order of the requests would tell it too.
    const asked = Promise.all(
      pictures.map(
        (url) =>
          new Promise<unknown>((done) => {
            const picture = new Image();
            picture.onload = picture.onerror = done;
            picture.src = url;
          }),
      ),
    );
    const read = () =>
      Promise.all([readNotes(data), asked]).then(
        ([{ choices }]) => (seen = choices),
        () => {},
      );
    void read();
    // In a new browser the choice arrives after this page.
    return data.subscribe((changes) => {
      if (changes.some(({ collection }) => collection === "settings")) void read();
    });
  });
  let opening = $state<string>();
  let failed = $state(false);

  /**
   * Saves the cover with the copied scene, and the faces with its people. Without a
   * connection the copy has none. After `given` nothing is saved: the next page has the
   * scene by then.
   */
  async function takePictures(example: Example, records: NewRecord[], given: AbortSignal) {
    try {
      // All of them are fetched, like the stories, so that the requests in a proxy's log do not
      // tell which one was opened. What is saved afterwards differs in size, as the copy does.
      const all = await fetchAll(pictures);
      // The scene comes last.
      const scene = records.at(-1)!;
      const cast = (scene.content as Scene).cast.map(({ piece }) => piece);
      const theirs = facesOf(example).map((url, n) => [cast[n]!, url] as const);
      const take = async ([id, url]: readonly [string, string | undefined]) => {
        const collection = records.find((one) => one.id === id)!.collection;
        if (!url || given.aborted) return;
        const picture = await data.savePicture(id, all.get(url)!);
        const kept = await data.get<{ picture?: string | null }>(id);
        if (given.aborted || kept?.state !== "open" || kept.content.picture) return;
        await data.save({ id, collection, parent: null, content: { ...kept.content, picture } });
      };
      await Promise.all([[scene.id, coverOf(example.id)] as const, ...theirs].map(take));
    } catch {
      // They can be chosen on the story's page, and on theirs.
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
      const scene = (await data.saveAll(records)).at(-1)!;
      // Its pictures go along, so that the copy looks like what was picked. Worth a short wait.
      const wait = new AbortController();
      const waited = new Promise((resolve) => setTimeout(resolve, 4000));
      await Promise.race([takePictures(example, records, wait.signal), waited]);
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
  {#each offered as example (example.id)}
    <li aria-busy={opening === example.id}>
      <Tile
        title={example.name}
        line={opening === example.id ? "Opening…" : example.tags.join(", ")}
        src={coverOf(example.id)}
        level={example.level ?? undefined}
        onclick={() => open(example)}
      />
    </li>
  {/each}
</ul>

<style>
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(210px, 46%), 1fr));
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li[aria-busy="true"] {
    opacity: 0.7;
  }
</style>
