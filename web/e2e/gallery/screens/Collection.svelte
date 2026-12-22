<script lang="ts">
  import CharacterCard from "../../../src/ui/CharacterCard.svelte";
  import SearchField from "../../../src/ui/SearchField.svelte";
  import { faces } from "./data";
  let query = $state("");
  const all = Object.values(faces);
  const found = $derived(all.filter((one) => one.name.toLowerCase().includes(query.toLowerCase())));
</script>

<h1>Your characters</h1>
<div class="search"><SearchField label="Search {all.length} characters" bind:value={query} /></div>
<ul>{#each found as one, index (one.name)}<li><CharacterCard name={one.name} line={one.line} src={one.src} accent={one.accent} model={["Lantern 12B", "Quill 70B"][index % 2]} /></li>{/each}</ul>

<style>
  .search { max-width: 420px; margin: 14px 0 22px; }
  ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 24px 18px; }
  @media (max-width: 640px) { ul { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
