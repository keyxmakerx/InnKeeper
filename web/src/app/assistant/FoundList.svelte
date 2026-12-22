<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Portrait from "../../ui/Portrait.svelte";
  import type { Pictures } from "../characters/pictures.svelte";
  import Shown from "../characters/Shown.svelte";
  import type { Found } from "./desk";
  import type { Talk } from "./talk.svelte";

  type Props = { talk: Talk; pictures: Pictures; found: readonly Found[]; onvisit: () => void };
  let { talk, pictures, found, onvisit }: Props = $props();

  const id = $props.id();
  const told = $derived(found.filter(({ keptBack }) => !keptBack));
  const back = $derived(found.filter(({ keptBack }) => keptBack));

  $effect(() => {
    for (const { thing } of found) pictures.want(thing.content.picture);
  });
</script>

{#snippet row({ thing, keptBack }: Found)}
  <li>
    <a href={talk.placeOf(thing)} onclick={onvisit}>
      <Portrait
        name={thing.name}
        src={pictures.get(thing.content.picture)}
        accent={talk.accentOf(thing.content)}
        size="small"
      />
      <span class="words">
        <span class="name"><Shown text={thing.name || "Without a name"} /></span>
        <span class="line">
          <!-- A scene and the story begun from it have the same name. -->
          <span class="kind">{talk.kindOf(thing)}</span>
          <Shown text={thing.content.summary} />
        </span>
      </span>
    </a>
    {#if keptBack}
      <Button
        small
        disabled={talk.busy}
        aria-label="Let it read {thing.name}"
        onclick={() => talk.handOver(thing)}>Let it read</Button
      >
    {/if}
  </li>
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
  li {
    display: flex;
    align-items: center;
    gap: 10px;
    border-bottom: 1px solid var(--line);
  }
  a {
    display: flex;
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 12px;
    min-height: 58px;
    color: inherit;
    text-decoration: none;
  }
  a:hover .name {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .words {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .name,
  .line {
    display: block;
    line-height: 1.25;
  }
  .name {
    font-weight: 700;
  }
  .line {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    color: var(--mut);
    font-size: 14px;
  }
  .kind::first-letter {
    text-transform: uppercase;
  }
  .kind {
    display: inline-block;
    margin-right: 4px;
    font-weight: 600;
  }
  .note {
    color: var(--mut);
    font-size: 14px;
  }
</style>
