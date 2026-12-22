<script lang="ts">
  import { storyRecords } from "../../src/app/characters/story/testing";
  import type { Data } from "../../src/app/data";
  import { address } from "../../src/app/shell/address";
  import Button from "../../src/ui/Button.svelte";

  let { data }: { data: Data } = $props();

  async function begin(crowd = 0) {
    const records = await storyRecords(crowd);
    await data.saveAll(records);
    location.hash = address.write(records.at(-1)!.id);
  }
</script>

<Button onclick={() => begin()}>Write a story</Button>
<Button onclick={() => begin(150)}>Write a crowded story</Button>
