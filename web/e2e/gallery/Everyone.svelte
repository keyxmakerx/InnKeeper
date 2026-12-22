<script lang="ts">
  import CharacterCard from "../../src/ui/CharacterCard.svelte";
  import LongList from "../../src/ui/LongList.svelte";
  import SearchField from "../../src/ui/SearchField.svelte";
  import { accents } from "../../src/ui/theme";

  const everyone = Array.from({ length: 2000 }, (_, index) => ({
    id: `c${index + 1}`,
    name: `Guest ${index + 1}`,
    accent: accents[index % accents.length]!,
  }));
  let query = $state("");
  const found = $derived(everyone.filter((one) => one.name.toLowerCase().includes(query.toLowerCase())));
</script>

<h1>Everyone</h1>
<div class="search"><SearchField label="Search 2,000 characters" bind:value={query} /></div>
<LongList label="Characters" items={found} key={(one) => one.id} rowHeight={210} columnWidth={120}>
  {#snippet row(one)}
    <div class="cell"><CharacterCard {...one} href="#browse" /></div>
  {/snippet}
</LongList>

<style>
  .search {
    max-width: 420px;
    margin: 14px 0 22px;
  }
  .cell {
    max-width: 160px;
    padding-right: 14px;
  }
</style>
