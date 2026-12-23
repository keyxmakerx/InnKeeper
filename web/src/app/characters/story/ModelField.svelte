<script lang="ts">
  import { chooseModel, modelsFor } from "../../../engine";
  import type { Audience } from "../../../protocol/Audience";
  import type { ModelRef } from "../../../protocol/ModelRef";
  import Select from "../../../ui/Select.svelte";
  import { type Models, sameModel, type SideJob } from "../../ai/mine.svelte";
  import { address } from "../../shell/address";
  import type { StoryPage } from "./page.svelte";

  type Props = {
    page: StoryPage;
    models: Models;
    label: string;
    /** What it is for, if the label does not say it. */
    about?: string;
    /** Whose model it is. None for the story's own. */
    voice?: Audience;
    /** Work that is nobody's voice, for which the user can have picked one for all stories. */
    job?: SideJob;
    value: ModelRef | null;
    onchange: (value: ModelRef | null) => void;
  };

  let { page, models, label, about, voice, job, value, onchange }: Props = $props();

  const key = (ref: ModelRef) => JSON.stringify([ref.service, ref.model]);
  const picked = $derived(value ? models.find(value) : undefined);
  /** What writes while nothing is picked here. */
  const usual = $derived.by(() => {
    if (job && models.wantedFor(job)) {
      const name = models.forJob(job)?.name;
      return { name, label: `Your usual one: ${name ?? "not there any more"}` };
    }
    const all = modelsFor(page.story!, voice ?? "narrator", models.default);
    const above = voice ? all : { user: all.user };
    const without = { ...above, member: null, narrator: null, outside: null };
    const found = chooseModel(without, models.choices.map(({ ref }) => ref));
    const name = found && models.find(found.model)?.name;
    if (!name) return { name, label: "Not chosen yet" };
    const from = { roleplay: "As the story", group: "As the group", user: "Your usual one" };
    return { name, label: `${from[found.source as keyof typeof from] ?? "Usual"}: ${name}` };
  });
  const options = $derived([
    { value: "", label: usual.label },
    ...models.choices.map(({ ref, name, service }) => ({ value: key(ref), label: `${name}, ${service}` })),
    // Its service moved or is gone. It stays until the user picks another.
    ...(value && !models.choices.some(({ ref }) => sameModel(ref, value))
      ? [{ value: key(value), label: models.ready ? "Not available any more" : "…" }]
      : []),
  ]);
  const hint = $derived.by(() => {
    if (!value) return about;
    if (!picked && job) return "Until you pick another, this work waits. It never goes to another by itself.";
    if (!picked) return models.ready ? `Until you pick another, ${usual.name ?? "nobody"} writes.` : about;
    // Picking one here sends nothing, and allows nothing yet.
    return page.allows(picked.ref.service)
      ? about
      : `${picked.service} has not read anything of this story yet. InnKeeper asks you before it does.`;
  });
</script>

{#if models.ready && !models.choices.length && !value}
  <p>You have no AI yet. <a href={address.services}>Add one</a></p>
{:else}
  <Select
    {label}
    {options}
    {hint}
    bind:value={
      () => (value ? key(value) : ""),
      (wanted) => {
        const choice = models.choices.find(({ ref }) => key(ref) === wanted);
        if (choice) onchange(choice.ref);
        else if (!wanted) onchange(null);
      }
    }
  />
{/if}
