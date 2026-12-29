<script lang="ts">
  import Button from "../../../ui/Button.svelte";
  import { unfold } from "../../../ui/motion";
  import { faces } from "../../characters/faces";
  import type { Person } from "./story";
  import Texts from "./Texts.svelte";

  type Props = {
    person: Person;
    /** Nobody else would be left, or it is whoever the user plays. */
    stays?: boolean;
    /** The pictures are open from the start. */
    all?: boolean;
    onpick: (face: string) => void;
    onfile: (file: File) => void;
    onchange: (part: string, text: string) => void;
    onout: () => void;
  };
  let { person, stays = false, all = $bindable(false), onpick, onfile, onchange, onout }: Props = $props();
  let changing = $state(false);
  let input: HTMLInputElement;
</script>

<!-- All of somebody, opened where they stand. -->
<div class="about">
  <Texts parts={person.parts} changing={changing && !person.page} {onchange} />
  <div class="ways">
    {#if person.isYours}
      <p>They are in Yours already, so they are not changed here.</p>
    {:else}
      {#if person.page}<Button small icon="edit" href={person.page}>Change</Button>
      {:else}<Button small icon={changing ? "done" : "edit"} onclick={() => (changing = !changing)}>{changing ? "Done" : "Change"}</Button>{/if}
      <Button small icon="picture" aria-expanded={all} onclick={() => (all = !all)}>All pictures</Button>
      <Button small icon="add" onclick={() => input.click()}>My own picture</Button>
    {/if}
    {#if !stays}<Button small onclick={onout}>Leave out</Button>{/if}
  </div>
  <input bind:this={input} class="unseen" type="file" tabindex="-1" accept="image/png,image/jpeg,image/webp,image/gif" aria-label="A picture of your own for {person.name}" onchange={() => { const [file] = input.files ?? []; if (file) onfile(file); input.value = ""; }} />
  {#if all}
    <!-- All at once: a log would show how far somebody scrolled. -->
    <div class="all" role="group" aria-label="All pictures" transition:unfold>
      {#each faces as face, at (face)}
        <button type="button" aria-label="Picture {at + 1}" aria-pressed={person.face === face} onclick={() => onpick(face)}><img src={face} alt="" /></button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .about {
    display: grid;
    gap: 12px;
  }
  .ways {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  p {
    flex-basis: 100%;
    color: var(--mut);
    font-size: 14px;
  }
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
