<script lang="ts">
  import { storyRecords } from "../../src/app/characters/story/testing";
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
<Button onclick={fill}>Fill the collection</Button>
