<script module lang="ts">
  export const levels = { none: "As I write", sfw: "SFW", nsfw: "NSFW", edge: "Edge" } as const;
  /** What each means for a story, for the user. */
  export const says: Readonly<Record<keyof typeof levels, string>> = {
    none: "Romance and violence are told as openly as you write them. The characters never make the first move.",
    sfw: "For every reader. Romance ends at a kiss, and fights stay without gore.",
    nsfw: "For adults. Sex and violence are welcome and told plainly.",
    edge: "For adults. The kinks and dark themes that you, the characters or the story name shape such scenes.",
  };
</script>

<script lang="ts">
  import type { LibraryLevel } from "../../protocol/LibraryLevel";
  import type { Piece } from "../../protocol/Piece";
  import Segments from "../../ui/Segments.svelte";
  import { hasMinors, saysAges, UNDER_18, withoutAge } from "./level";
  import MissingAges from "./MissingAges.svelte";

  type Props = {
    value: LibraryLevel | null;
    /** Everybody in the story, also whom the user plays. */
    people: readonly Piece[];
    /** Other people play in this story too, so the level does not count. */
    shared: boolean;
    /** False where what is around it says so already. */
    titled?: boolean;
    onchange: (value: LibraryLevel | null) => void;
    /** Saves an age that was missing. */
    onage: (id: string, age: number) => void | Promise<unknown>;
    /** Closes what this stands in, once the assistant is asked for the ages. Leave out where
     * the assistant does not know who is meant. */
    onleave?: () => void;
  };
  let { value, people, shared, titled = true, onchange, onage, onleave }: Props = $props();

  type Choice = keyof typeof levels;
  const options = (Object.keys(levels) as Choice[]).map((value) => ({ value, label: levels[value] }));

  const chosen = $derived<Choice>(value ?? "none");
  const minors = $derived(hasMinors(people));
  const ageless = $derived(withoutAge(people));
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
    {:else if !minors || chosen === "sfw"}
      {says[chosen]}
    {/if}
    {#if minors && chosen !== "sfw"}
      Somebody here is under 18. {UNDER_18}
    {/if}
  </p>
  {#if !shared && saysAges(value, people)}
    <MissingAges people={ageless} {onage} {onleave} />
  {/if}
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
