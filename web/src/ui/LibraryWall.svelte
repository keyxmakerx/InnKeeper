<script lang="ts">
  import CharacterCard from "./CharacterCard.svelte";
  import Icon from "./Icon.svelte";
  import LevelBadge from "./LevelBadge.svelte";
  import type { WallItem } from "./library";
  import SceneCard from "./SceneCard.svelte";
  import { voiceClass } from "./theme";

  let { items }: { items: readonly WallItem[] } = $props();
</script>

<!-- What others published. Scenes are twice as wide as people, and small things fill the gaps. -->
<ul class="comes-each">
  {#each items as item (item.id)}
    <li class={item.kind}>
      <div class="level"><LevelBadge level={item.level} /></div>
      {#if item.kind === "scene" || (item.kind === "map" && item.src)}
        <SceneCard title={item.title} line="by {item.by}" src={item.src} cast={item.cast} href={item.href} />
      {:else if item.kind === "person"}
        <CharacterCard name={item.title} line={item.line} src={item.src} accent={item.accent} href={item.href} />
      {:else}
        <a href={item.href} class={voiceClass(item.accent)}>
          <Icon name={item.kind === "map" ? "map" : "book"} size={26} />
          <b>{item.title}</b>
          <span>{item.line}</span>
        </a>
      {/if}
      {#if item.mine}<p>{#if item.mine === "old"}<b class="new">Newer version</b>{:else}<b>You have this</b>{/if}</p>{/if}
    </li>
  {/each}
</ul>

<style>
  ul {
    display: grid;
    grid-auto-flow: dense;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: 28px 20px;
  }
  li {
    position: relative;
    min-width: 0;
  }
  /* On the corner of a picture. In an arch the corner is free. */
  .level {
    position: absolute;
    z-index: 1;
    top: 8px;
    right: 8px;
    pointer-events: none; /* the card under it is pressed */
  }
  .person .level {
    top: 0;
    right: 0;
  }
  .scene,
  .map {
    grid-column: span 2;
  }
  a {
    display: grid;
    align-content: end;
    gap: 6px;
    min-height: 200px;
    padding: 14px 14px 14px 22px;
    border-radius: var(--r-pic);
    /* A book: its spine turns into the cover. */
    background: linear-gradient(90deg, color-mix(in srgb, var(--voice) 62%, var(--panel)), color-mix(in srgb, var(--voice) 18%, var(--panel)) 13px 55%, color-mix(in srgb, var(--voice) 10%, var(--panel)));
    box-shadow: var(--low);
    color: inherit;
    overflow-wrap: anywhere;
    text-decoration: none;
  }
  a :global(svg) {
    margin-bottom: auto;
    color: var(--voice);
  }
  a b {
    font: 700 20px/1.12 var(--head);
  }
  a:hover b {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  a span {
    color: var(--mut);
    font-size: 14px;
    line-height: 1.3;
  }
  p {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 6px;
  }
  p b {
    padding: 2px 10px;
    border-radius: var(--r-pill);
    background: var(--soft);
    font-size: 13px;
    font-weight: 600;
  }
  p .new {
    background: var(--mark);
    color: var(--onmark);
  }
  @media (max-width: 640px) {
    ul {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 24px 14px;
    }
  }
</style>
