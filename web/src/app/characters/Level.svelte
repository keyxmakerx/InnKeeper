<script module lang="ts">
  export const levels = { none: "As I write", sfw: "SFW", nsfw: "NSFW", edge: "Edge" } as const;
</script>

<script lang="ts">
  import type { LibraryLevel } from "../../protocol/LibraryLevel";
  import Segments from "../../ui/Segments.svelte";

  type Props = {
    value: LibraryLevel | null;
    /** Somebody in the story is said to be under 18. */
    minors: boolean;
    /** Other people play in this story too, so the level does not count. */
    shared: boolean;
    /** False where what is around it says so already. */
    titled?: boolean;
    onchange: (value: LibraryLevel | null) => void;
  };
  let { value, minors, shared, titled = true, onchange }: Props = $props();

  type Choice = keyof typeof levels;
  const options = (Object.keys(levels) as Choice[]).map((value) => ({ value, label: levels[value] }));

  const says: Record<Choice, string> = {
    none: "Romance and violence are told as openly as you write them.",
    sfw: "For every reader. Romance ends at a kiss, and fights stay without gore.",
    nsfw: "For adults. Sex and violence are welcome and told plainly.",
    edge: "For adults. The kinks and dark themes that you, the characters or the story name shape such scenes.",
  };
  const chosen = $derived<Choice>(value ?? "none");
</script>

<div class="level">
  {#if titled}<strong>How open it is</strong>{/if}
  <Segments
    label="How open it is"
    {options}
    bind:value={() => chosen, (now) => onchange(now === "none" ? null : now)}
  />
  <p>
    {#if shared}
      While others play in this story, it is told as openly as all of you write, whatever is chosen here.
    {:else}
      {says[chosen]}
    {/if}
    {#if minors && chosen !== "sfw"}
      Somebody in this story is under 18, so the AI is not invited to write sexual scenes.
    {/if}
  </p>
</div>

<style>
  .level {
    display: grid;
    justify-items: start;
    gap: 6px;
  }
  strong {
    font-weight: 600;
  }
  p {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.4;
  }
</style>
