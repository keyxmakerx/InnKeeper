<script lang="ts">
  import { storyRecords } from "../../src/app/characters/story/testing";
  import { partedRecords } from "../../src/app/map/testing";
  import { newPiece } from "../../src/engine";
  import type { Data } from "../../src/app/data";
  import { address } from "../../src/app/shell/address";
  import Button from "../../src/ui/Button.svelte";

  let { data }: { data: Data } = $props();

  async function begin(crowd = 0) {
    const records = await storyRecords(crowd);
    await data.saveAll(records);
    location.hash = address.write(records.at(-1)!.id);
  }

  /** Marta said where she is heading, and is on the way now. */
  async function part() {
    const { records, story } = await partedRecords(false, 1);
    await data.saveAll(records);
    location.hash = address.write(story);
  }

  /** As if the assistant had written in Marta, the story and the lorebook after reading other things. */
  async function draft() {
    const records = await storyRecords();
    for (const wanted of ["character", "lorebook", "chat"]) {
      const one = records.find(({ collection }) => collection === wanted)!;
      one.content = { ...(one.content as object), drafted_from_private: true };
    }
    await data.saveAll(records);
    location.hash = address.write(records.at(-1)!.id);
  }

  let ai = $state("");

  /** An AI service of one's own, which the test runs itself. */
  async function addAi() {
    await data.save({
      collection: "provider",
      content: {
        name: "The Attic",
        kind: "openai_compatible",
        base_url: ai,
        key: null,
        no_retention: true,
        models: [
          { id: "small", name: "Small One", context_tokens: null },
          { id: "large", name: "Large One", context_tokens: null },
          { id: "brush", name: "Brush", context_tokens: null, purpose: "pictures" },
        ],
      },
    });
    ai = "";
  }

  /** 150 characters and 1,000 entries of lore. */
  async function fill() {
    const records = await storyRecords(150);
    const book = records.find(({ collection }) => collection === "lorebook")!.id;
    const lore = Array.from({ length: 1000 }, (_, n) => {
      const content = { ...newPiece({ built_in: "place" }, []), name: `Room ${n + 1}` };
      return { id: content.id, collection: "lore" as const, parent: book, content };
    });
    await data.saveAll([...records, ...lore]);
    location.hash = address.collection;
  }
</script>

<Button onclick={() => begin()}>Write a story</Button>
<Button onclick={() => begin(150)}>Write a crowded story</Button>
<Button onclick={draft}>Write a story with the assistant</Button>
<Button onclick={part}>Write a story in which somebody leaves</Button>
<Button onclick={fill}>Fill the collection</Button>
<input aria-label="Address of an AI" bind:value={ai} />
<Button onclick={addAi}>Add the AI</Button>
