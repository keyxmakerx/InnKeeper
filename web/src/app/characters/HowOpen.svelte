<script lang="ts">
  import type { LibraryLevel } from "../../protocol/LibraryLevel";
  import type { Piece } from "../../protocol/Piece";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import LevelBadge from "../../ui/LevelBadge.svelte";
  import { levelNames } from "../../ui/library";
  import { countingLevel, hasMinors } from "./level";
  import Level from "./Level.svelte";

  type Props = {
    value: LibraryLevel | null;
    /** Everybody in it, also whom the user plays. */
    people: readonly Piece[];
    onchange: (value: LibraryLevel | null) => void;
    /** Saves an age that was missing. */
    onage: (id: string, age: number) => void;
  };
  let { value, people, onchange, onage }: Props = $props();

  let open = $state(false);
  const counts = $derived(countingLevel(value, hasMinors(people)));
</script>

<!-- How openly a story is told, on its picture. A press opens the choice. -->
<button
  type="button"
  aria-haspopup="dialog"
  aria-label="How open it is: {counts ? levelNames[counts] : 'as you write'}"
  onclick={() => (open = true)}
>
  <LevelBadge level={counts} about="" />
</button>
<Dialog bind:open title="How open it is">
  <Level {value} {people} shared={false} titled={false} {onchange} {onage} onleave={() => (open = false)} />
  {#snippet actions()}<Button look="main" onclick={() => (open = false)}>Done</Button>{/snippet}
</Dialog>

<style>
  button {
    position: relative;
    display: inline-flex;
    border-radius: var(--r-pill);
  }
  /* Room for a thumb. */
  button::after {
    content: "";
    position: absolute;
    inset: -9px 0;
  }
  button:hover {
    filter: brightness(1.12);
  }
</style>
