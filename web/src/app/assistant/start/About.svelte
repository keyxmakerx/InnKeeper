<script lang="ts">
  import Button from "../../../ui/Button.svelte";
  import AllFaces from "./AllFaces.svelte";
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
    <AllFaces {person} {onpick} />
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
</style>
