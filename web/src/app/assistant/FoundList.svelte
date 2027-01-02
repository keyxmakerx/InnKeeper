<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import type { Pictures } from "../characters/pictures.svelte";
  import type { Found } from "./desk";
  import FoundRow from "./FoundRow.svelte";
  import type { Talk } from "./talk.svelte";

  type Props = { talk: Talk; pictures: Pictures; found: readonly Found[]; onvisit: () => void };
  let { talk, pictures, found, onvisit }: Props = $props();

  const id = $props.id();
  const told = $derived(found.filter(({ keptBack }) => !keptBack));
  const back = $derived(found.filter(({ keptBack }) => keptBack));

  /** Two scenes can have one name. Then the row says who is in each. */
  const whoIn = (thing: Found["thing"]) =>
    thing.collection === "scene" && found.some(({ thing: one }) => one.id !== thing.id && one.collection === "scene" && one.name === thing.name) ? talk.whoIn(thing) : "";

  $effect(() => {
    for (const { thing } of found) pictures.want(thing.content.picture);
  });
</script>

{#snippet row({ thing, keptBack }: Found)}
  {const name = $derived(talk.drafts.nameOf(thing))}
  {const isCovered = $derived(talk.drafts.isCovered(thing))}
  <FoundRow
    {name}
    kind={[talk.kindOf(thing), whoIn(thing)].filter(Boolean).join(" ")}
    line={isCovered ? "Covered, to be found out by playing." : thing.content.summary}
    href={talk.placeOf(thing)}
    src={isCovered ? undefined : pictures.get(thing.content.picture)}
    accent={talk.accentOf(thing.content)}
    {onvisit}
  >
    {#if keptBack}
      <Button
        small
        disabled={talk.busy}
        aria-label="Let it read {name}"
        onclick={() => talk.handOver(thing)}>Let it read</Button
      >
    {/if}
  </FoundRow>
{/snippet}

{#if told.length}
  <ul aria-label="Found">
    {#each told as one (one.thing.id)}{@render row(one)}{/each}
  </ul>
{/if}
{#if back.length}
  <div>
    <p class="note" id="{id}-back">
      Also found, but not told to {talk.choice?.service ?? "the AI"}, because it may not read
      {back.length > 1 ? "these" : "this"}.
      {#if back.some(({ thing }) => thing.collection === "chat")}
        If you let it read a story, it may do so from now on, also to play.
      {/if}
    </p>
    <ul aria-labelledby="{id}-back">
      {#each back as one (one.thing.id)}{@render row(one)}{/each}
    </ul>
  </div>
{/if}

<style>
  .note {
    color: var(--mut);
    font-size: 14px;
  }
</style>
