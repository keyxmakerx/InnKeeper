<script lang="ts">
  import Icon from "../../../ui/Icon.svelte";
  import { voiceClass } from "../../../ui/theme";
  import type { Person } from "./story";

  let { person, onpick }: { person: Person; onpick: (face: string | undefined) => void } = $props();

  /** The three. One from all pictures or of the person's own takes the place of the last. */
  const faces = $derived.by(() => {
    const { face, offered } = person;
    return face && !offered.includes(face) ? [...offered.slice(0, 2), face] : offered;
  });
</script>

<!-- One tap picks, a second one takes it back. -->
{#if faces.length}
  <div class={["three", voiceClass(person.accent), { picked: person.face }]} role="group" aria-label="A face for {person.name}">
    {#each faces as face, at (face)}
      <button type="button" aria-pressed={person.face === face} aria-label="Face {at + 1}" onclick={() => onpick(person.face === face ? undefined : face)}>
        <img src={face} alt="" />
        {#if person.face === face}<span class="mark"><Icon name="done" size={14} /></span>{/if}
      </button>
    {/each}
  </div>
{/if}

<style>
  .three {
    display: grid;
    grid-template-columns: repeat(3, var(--face-wide, minmax(0, 1fr)));
    gap: 10px;
  }
  button {
    position: relative;
    aspect-ratio: 1 / 1.1;
    border-radius: min(var(--r-face), 14px);
  }
  img {
    width: 100%;
    height: 100%;
    border-radius: inherit;
    object-position: 50% 15%;
    transition: opacity 0.3s, filter 0.3s;
  }
  .picked button:not([aria-pressed="true"]) img {
    opacity: 0.5;
    filter: saturate(0.5);
  }
  .picked button:not([aria-pressed="true"]):hover img {
    opacity: 0.8;
  }
  [aria-pressed="true"] {
    outline: 3px solid var(--acc);
    outline-offset: -1px;
  }
  button:focus-visible {
    outline: 3px solid var(--ink);
    outline-offset: 1px;
  }
  .mark {
    position: absolute;
    right: -4px;
    bottom: -4px;
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: var(--r-round);
    background: var(--acc);
    color: var(--onacc);
  }
</style>
