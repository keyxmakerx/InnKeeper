<script lang="ts">
  import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
  import { levelNames } from "../../ui/library";
  import { kindNames } from "../library/words";
  import { address } from "../shell/address";
  import FoundRow from "./FoundRow.svelte";

  type Props = { published: readonly CatalogueEntry[]; onvisit: () => void };
  let { published, onvisit }: Props = $props();

  const id = $props.id();
  const kindOf = ({ kind, level, creator }: CatalogueEntry) =>
    `${kindNames[kind]}${level === "sfw" ? "" : `, ${levelNames[level]}`}, by ${creator.name}.`;
</script>

<!-- Without pictures, because fetching one tells the server who looks at what. -->
<div>
  <p id="{id}-from">From the library</p>
  <ul aria-labelledby="{id}-from">
    {#each published as entry (entry.id)}
      <FoundRow
        name={entry.name}
        kind={kindOf(entry)}
        line={entry.summary}
        href={address.libraryItem(entry.id)}
        {onvisit}
      />
    {/each}
  </ul>
</div>

<style>
  p {
    color: var(--mut);
    font-size: 14px;
  }
</style>
