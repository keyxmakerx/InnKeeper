<script lang="ts">
  import Notice from "../../ui/Notice.svelte";
  import SceneCard from "../../ui/SceneCard.svelte";
  import inn from "../../ui/scenes/inn.webp";
  import type { Kind } from "../../protocol/Kind";
  import { copyExample, type Example, examples } from "../characters/examples";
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

  /** Makes a copy that belongs to the person, and leads to its beginning. */
  async function open(example: Example) {
    if (opening) return;
    opening = example.id;
    failed = false;
    try {
      // All of them, so that a proxy's log does not tell which one was opened.
      await Promise.all(examples.map(({ load }) => load()));
      const kinds = (await data.list<Kind>("kind")).flatMap((kind) =>
        kind.state === "open" ? [kind.content] : [],
      );
      const ids = await data.saveAll(recordsOf(await copyExample(example, kinds)));
      // The scene comes last.
      location.hash = address.begin(ids.at(-1)!);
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
