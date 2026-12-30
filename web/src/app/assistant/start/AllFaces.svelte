<script lang="ts">
  import { unfold } from "../../../ui/motion";
  import { faces } from "../../characters/faces";
  import type { Person } from "./story";

  let { person, onpick }: { person: Person; onpick: (face: string) => void } = $props();
</script>

<!-- All at once: a log would show how far somebody scrolled. -->
<div class="all" role="group" aria-label="All pictures" transition:unfold>
  {#each faces as face, at (face)}
    <button type="button" aria-label="Picture {at + 1}" aria-pressed={person.face === face} onclick={() => onpick(face)}><img src={face} alt="" /></button>
  {/each}
</div>

<style>
  .all {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(62px, 1fr));
    gap: 6px;
    max-height: 300px;
    padding: 3px;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-color: var(--edge) transparent;
    scrollbar-width: thin;
  }
  .all button {
    aspect-ratio: 1;
    border-radius: min(var(--r-face), 12px);
  }
  img {
    width: 100%;
    height: 100%;
    border-radius: inherit;
    object-position: 50% 15%;
  }
  .all button:hover img {
    filter: brightness(1.1);
  }
  [aria-pressed="true"] {
    outline: 3px solid var(--acc);
    outline-offset: -1px;
  }
  .all button:focus-visible {
    outline: 3px solid var(--ink);
  }
</style>
