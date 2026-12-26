<script lang="ts">
  import type { AiJob } from "../../protocol/AiJob";
  import type { Option } from "../../ui/Choice.svelte";
  import Panel from "../../ui/Panel.svelte";
  import { accepts } from "./index";
  import { NAME } from "../assistant/name";
  import JobLine from "./JobLine.svelte";
  import { JOBS, NO_TOOLS } from "./jobs";
  import { type Choice, labelOf, type Models, sameModel } from "./mine.svelte";

  type Props = {
    models: Models;
    /** Leads to where an own service is added. */
    onadd: () => void;
  };
  let { models, onadd }: Props = $props();

  /** What there is has been read, so an empty list is really empty. */
  const isKnown = $derived(models.ready && (models.isWhole || models.offerProblem !== null));

  /** Not one AI of any kind. Then there is nothing to pick, and one sentence says so. */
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
      ...(start ? [{ value: BEGIN, label: `As set here: ${labelOf(start)}` }] : []),
      ...(optional ? [{ value: NONE, label: without }] : []),
      ...all.map((one, at) => ({ value: String(at), label: labelOf(one) })),
    ];
  }

  /** Whoever answers as the assistant cannot use tools. */
  let cannotAct = $state(false);
  $effect(() => {
    const ref = models.wantedFor("keeper") ?? models.default;
    const keeper = ref ? models.find(ref) : undefined;
    cannotAct = false;
    if (!keeper) return;
    let isOver = false;
    accepts(keeper.target).then(
      ({ tools }) => {
        if (!isOver) cannotAct = !tools;
      },
      // A service that cannot be read says so elsewhere.
      () => {},
    );
    return () => void (isOver = true);
  });

  function noteOf(job: AiJob, value: string, all: readonly Choice[]): string | undefined {
    if (value === GONE && models.isWhole) {
      return "The one you picked is not there. Nothing goes to another by itself.";
    }
    const notes = [];
    if (value === BEGIN) notes.push("Set by whoever runs this InnKeeper. You can change it.");
    // It is shown as if it had been picked.
    else if ((job === "story" || job === "pictures") && !picked(job) && all.length > 1) {
      notes.push("The first in this list, until you pick one.");
    }
    if (job === "keeper" && cannotAct) notes.push(NO_TOOLS);
    return notes.join(" ") || undefined;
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
  line={hasNone
    ? `Writing the story, picking who speaks next, remembering, ${NAME} and pictures can each have their own. You pick them here once there is an AI.`
    : "A story can have others. Whatever you pick, each story asks you before a new service reads it."}
>
  {#if !hasNone}
    <ul>
      {#each JOBS as { job, title, about, without } (job)}
        {const all = $derived(models.suitedTo(job))}
        {const value = $derived(valueOf(job, all))}
        {const isGone = $derived(value === GONE && models.isWhole)}
        <JobLine
          {title}
          {about}
          note={noteOf(job, value, all)}
          warn={isGone}
          options={optionsOf(job, without, all)}
          {value}
          disabled={!models.ready}
          onpick={(wanted) => pick(job, wanted, all)}
          onadd={all.length === 0 && isKnown ? onadd : undefined}
        />
      {/each}
    </ul>
  {/if}
</Panel>

<style>
  ul {
    display: grid;
  }
</style>
