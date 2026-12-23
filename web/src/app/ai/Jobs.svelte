<script lang="ts">
  import type { AiJob } from "../../protocol/AiJob";
  import type { Option } from "../../ui/Choice.svelte";
  import Button from "../../ui/Button.svelte";
  import Panel from "../../ui/Panel.svelte";
  import JobLine from "./JobLine.svelte";
  import { JOBS } from "./jobs";
  import { type Choice, type Models, sameModel } from "./mine.svelte";

  type Props = {
    models: Models;
    /** Leads to where an own service is added. */
    onadd: () => void;
  };
  let { models, onadd }: Props = $props();

  /** What there is has been read, so an empty list is really empty. */
  const isKnown = $derived(models.ready && (models.isWhole || models.offerProblem !== null));

  /** Not one AI of any kind. Then one button is enough. */
  const hasNone = $derived(isKnown && JOBS.every(({ job }) => models.suitedTo(job).length === 0));

  // Values of the choices that are no model.
  const BEGIN = "begin";
  const NONE = "none";
  const GONE = "gone";

  const picked = (job: AiJob) => (job === "story" ? models.chosenDefault : models.pickedFor(job));

  function valueOf(job: AiJob, all: readonly Choice[]): string {
    const ref = picked(job);
    if (ref) {
      // A model's name can hold anything, so its place in the list is the value.
      const at = all.findIndex((one) => sameModel(one.ref, ref));
      return at < 0 ? GONE : String(at);
    }
    if (ref === undefined && models.beginning(job)) return BEGIN;
    // What counts without a choice is shown as what it is.
    return job === "story" || job === "pictures" ? "0" : NONE;
  }

  function optionsOf(job: AiJob, without: string, all: readonly Choice[]): Option[] {
    const start = models.beginning(job);
    const optional = job !== "story" && job !== "pictures";
    return [
      ...(valueOf(job, all) === GONE
        ? [{ value: GONE, label: models.isWhole ? "Not there any more" : "…", disabled: true }]
        : []),
      ...(start ? [{ value: BEGIN, label: `As set here: ${start.name}, ${start.service}` }] : []),
      ...(optional ? [{ value: NONE, label: without }] : []),
      ...all.map(({ name, service }, at) => ({ value: String(at), label: `${name}, ${service}` })),
    ];
  }

  function pick(job: AiJob, value: string, all: readonly Choice[]) {
    const ref = value === BEGIN ? undefined : (all[Number(value)]?.ref ?? null);
    if (job === "story") models.setDefault(ref ?? null);
    else models.pick(job, ref);
  }
</script>

<Panel
  title="Which AI does what"
  icon="quill"
  line="A story can have others. Whatever you pick, each story asks you before a new service reads it."
  action={hasNone ? add : undefined}
>
  <ul>
    {#each JOBS as { job, title, about, without } (job)}
      {const all = $derived(models.suitedTo(job))}
      {const value = $derived(valueOf(job, all))}
      {const isGone = $derived(value === GONE && models.isWhole)}
      <JobLine
        {title}
        {about}
        note={isGone
          ? "The one you picked is not there. Nothing goes to another by itself."
          : value === BEGIN
            ? "Set by whoever runs this InnKeeper. You can change it."
            : hasNone
              ? "None yet"
              : undefined}
        warn={isGone}
        options={hasNone ? [] : optionsOf(job, without, all)}
        {value}
        disabled={!models.ready}
        onpick={(wanted) => pick(job, wanted, all)}
        onadd={all.length === 0 && isKnown && !hasNone ? onadd : undefined}
      />
    {/each}
  </ul>
</Panel>

{#snippet add()}
  <Button icon="add" small onclick={onadd}>Add an AI service</Button>
{/snippet}

<style>
  ul {
    display: grid;
  }
</style>
