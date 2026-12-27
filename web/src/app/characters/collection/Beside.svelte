<script lang="ts">
  import type { Piece } from "../../../protocol/Piece";
  import type { LibraryLevel } from "../../../protocol/LibraryLevel";
  import type { Scene } from "../../../protocol/Scene";
  import Button from "../../../ui/Button.svelte";
  import CharacterCard from "../../../ui/CharacterCard.svelte";
  import SceneCard from "../../../ui/SceneCard.svelte";
  import inn from "../../../ui/scenes/inn.webp";
  import { address } from "../../shell/address";
  import { personaLine } from "../personas";
  import type { Pictures } from "../pictures.svelte";
  import type { Shelf } from "./shelf.svelte";

  type Props = {
    shelf: Shelf;
    pictures: Pictures;
    castOf: (scene: Scene) => { name: string; src?: string }[];
    levelOf: (scene: Scene) => LibraryLevel | undefined;
    /** Opens one of them. */
    onopen: (id: string) => void;
    onscene: (id: string) => void;
    /** Shows all of one sort. */
    onall: (part: "you" | "lore" | "scenes") => void;
    onmake: (what: "persona" | "lorebook") => void;
  };
  let { shelf, pictures, castOf, levelOf, onopen, onscene, onall, onmake }: Props = $props();

  const SOME = { scenes: 4, you: 4, books: 5 };
  const scenes = $derived(shelf.scenes.slice(0, SOME.scenes));
  const you = $derived(shelf.personas.slice(0, SOME.you));
  /** Templates come first. */
  const all = $derived([...shelf.books].sort((a, b) => Number(a.for_story) - Number(b.for_story)));
  const books = $derived(all.slice(0, SOME.books));
  const want = (one: Scene | Piece) => () => pictures.want(one.picture);
  const entries = (many: number) => (many === 1 ? "1 entry" : `${many} entries`);
</script>

<!-- On a wide screen, below a short list of characters: a little of everything else. -->
<div class="beside">
  <section class="wide" aria-labelledby="beside-scenes">
    <header>
      <h2 id="beside-scenes">Scenes</h2>
      {#if shelf.scenes.length > scenes.length}
        <Button small onclick={() => onall("scenes")}>All {shelf.scenes.length} scenes</Button>
      {/if}
    </header>
    {#if scenes.length}
      <ul class="scenes">
        {#each scenes as scene (scene.id)}
          <li {@attach want(scene)}>
            <SceneCard
              title={scene.name}
              line={scene.summary}
              whole={false}
              src={scene.picture ? pictures.get(scene.picture) : inn}
              level={levelOf(scene)}
              cast={castOf(scene)}
              onclick={() => onscene(scene.id)}
            />
          </li>
        {/each}
      </ul>
    {:else}
      <p>None yet. They arrive with the stories you try or copy.</p>
      <div><Button icon="stories" href={address.start}>Pick a story</Button></div>
    {/if}
  </section>
  <section aria-labelledby="beside-you">
    <header>
      <h2 id="beside-you">Whom you play</h2>
      {#if shelf.personas.length > you.length}
        <Button small onclick={() => onall("you")}>All {shelf.personas.length} you play</Button>
      {/if}
    </header>
    {#if you.length}
      <ul class="you">
        {#each you as piece (piece.id)}
          <li {@attach want(piece)}>
            <CharacterCard
              name={piece.name}
              line={personaLine(piece)}
              src={pictures.get(piece.picture)}
              accent={piece.accent ?? undefined}
              onclick={() => onopen(piece.id)}
            />
          </li>
        {/each}
      </ul>
    {:else}
      <p>Nobody yet. You can also make somebody when a story begins.</p>
      <div><Button icon="add" onclick={() => onmake("persona")}>Somebody to play</Button></div>
    {/if}
  </section>
  <section aria-labelledby="beside-lore">
    <header>
      <h2 id="beside-lore">Lorebooks</h2>
      {#if all.length > books.length}
        <Button small onclick={() => onall("lore")}>All lore</Button>
      {/if}
    </header>
    {#if books.length}
      <ul class="books">
        {#each books as book (book.id)}
          <li>
            <button type="button" onclick={() => onopen(book.id)}>
              <b>{book.name}</b>
              <span>{entries(shelf.whole(book.id)?.pieces.length ?? 0)}{book.for_story ? ", made for a story" : ""}</span>
            </button>
          </li>
        {/each}
      </ul>
    {:else}
      <p>None yet. A lorebook tells the AI about your world.</p>
      <div><Button icon="add" onclick={() => onmake("lorebook")}>New lorebook</Button></div>
    {/if}
  </section>
</div>

<style>
  .beside {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 30px 28px;
    margin-top: 8px;
  }
  .wide {
    grid-column: 1 / -1;
  }
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 12px;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 36px;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .scenes,
  .you {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 18px 14px;
  }
  .scenes :global(:is(.title, .line)) {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  p,
  .books span {
    color: var(--mut);
  }
  .books li + li {
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .books button {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 14px;
    width: 100%;
    min-height: 48px;
    padding: 10px 4px;
    text-align: left;
  }
  .books button:hover b {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  .books b {
    min-width: 0;
    overflow-wrap: anywhere;
    font: 600 var(--label-size) / 1.3 var(--knob-font);
  }
  .books span {
    flex: none;
    font-size: 13.5px;
  }
</style>
