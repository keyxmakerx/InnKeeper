<script lang="ts">
  import Segments from "../../ui/Segments.svelte";
  import type { CloseChoices } from "../../protocol/CloseChoices";
  import { chosen, inWords, type Question, questions, usual } from "./choices";

  type Props = {
    which: Question;
    value: string | boolean | null;
    /** The change, as a part of the choices. */
    onchange: (part: Partial<CloseChoices>) => void;
    /** The menu above this one, and what it says. The first choice is then to leave it so. */
    above?: { name: string; value: string | boolean | null } | undefined;
    /** False where what is around it says so already. */
    titled?: boolean;
  };
  let { which, value, onchange, above, titled = true }: Props = $props();

  const { title, options, line } = $derived(questions[which]);
  const AS_ABOVE = "above";
  const all = $derived([
    ...(above ? [{ value: AS_ABOVE, label: `As in ${above.name}` }] : []),
    ...Object.entries(options).map(([value, label]) => ({ value, label })),
  ]);
</script>

<div class="ask">
  {#if titled}<h3>{title}</h3>{/if}
  <Segments
    label={title}
    options={all}
    bind:value={() => (value === null ? (above ? AS_ABOVE : usual(which)) : String(value)),
    (now) => onchange(chosen(which, now === AS_ABOVE ? null : now))}
  />
  {#if above && value === null}<p>{above.name} says “{inWords(which, above.value)}”.</p>{/if}
  {#if line && titled}<p>{line}</p>{/if}
</div>

<style>
  .ask { display: grid; justify-items: start; gap: 6px; min-width: 0; }
  h3 { margin: 0; font: inherit; font-weight: 600; }
  p { margin: 0; color: var(--mut); font-size: 14px; line-height: 1.4; }
</style>
