<script lang="ts">
  import JobLine from "../../app/ai/JobLine.svelte";
  import { JOBS, NO_TOOLS } from "../../app/ai/jobs";
  import type { AiJob } from "../../protocol/AiJob";
  import type { ServiceInfo } from "../../protocol/ServiceInfo";
  import Notice from "../../ui/Notice.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";

  let { services, changed }: { services: ServiceInfo[]; changed: () => Promise<unknown> } = $props();

  const NONE = "";
  const models = $derived(
    services.flatMap((service) =>
      service.models.map(({ id, settings, starts_as }) => ({
        id,
        name: `${settings.name}, ${service.settings.name}`,
        purpose: settings.purpose,
        enabled: settings.enabled,
        tools: settings.tools,
        starts_as,
      })),
    ),
  );
  type Model = (typeof models)[number];

  /** Whoever picks none gets the first by name, as the server sorts them. */
  function firstOf(suited: readonly Model[]): Model | undefined {
    const on = suited.filter(({ enabled }) => enabled);
    return on.sort((a, b) => (a.name < b.name ? -1 : 1))[0];
  }
  const startOf = (job: AiJob) => models.find(({ starts_as, enabled }) => enabled && starts_as.includes(job));
  const writers = $derived(models.filter(({ purpose }) => purpose === "chat"));

  function noteOf(job: AiJob, suited: readonly Model[], now: Model | undefined): string | undefined {
    if (suited.length === 0) return "None here does this yet.";
    if (now && !now.enabled) return "It is switched off, so nobody begins with it.";
    if (!now && (job === "story" || job === "pictures")) {
      const first = firstOf(suited);
      return first && `Until you set one, people begin with the first by name: ${first.name}.`;
    }
    if (job !== "keeper") return undefined;
    const keeper = now ?? startOf("story") ?? firstOf(writers);
    if (!keeper || keeper.tools) return undefined;
    const whose = now ? "" : `It uses the one that writes the story, ${keeper.name}. `;
    return `${whose}${NO_TOOLS} If it can, tick that under “Change” beside the model.`;
  }

  const saving = new Sending({ not_found: "This model is gone. Reload the page." });

  const pick = (job: AiJob, model: string) =>
    saving.run(undefined, async () => {
      await desk.call(() => api.setStartingModel({ job, model: model || null }));
      // Also if it was not saved, so that the line shows what counts.
      await changed();
    });
</script>

<section aria-labelledby="starting">
  <h2 id="starting">Which AI does what</h2>
  <p>
    What everyone begins with until they pick their own. It allows nothing: each story still asks
    before a service reads it. You do not see what people pick, and they can add their own.
  </p>
  {#if saving.problem}<Notice look="problem">{saving.problem}</Notice>{/if}
  <ul>
    {#each JOBS as { job, title, about, purposes } (job)}
      {const suited = $derived(models.filter(({ purpose }) => purposes.includes(purpose)))}
      {const now = $derived(suited.find(({ starts_as }) => starts_as.includes(job)))}
      <JobLine
        {title}
        {about}
        note={noteOf(job, suited, now)}
        options={suited.length === 0
          ? []
          : [
              { value: NONE, label: "Not set" },
              ...suited.map(({ id, name, enabled }) => ({
                value: id,
                label: enabled ? name : `${name}, switched off`,
                disabled: !enabled,
              })),
            ]}
        value={now?.id ?? NONE}
        disabled={saving.busy}
        onpick={(model) => pick(job, model)}
      />
    {/each}
  </ul>
</section>

<style>
  section {
    display: grid;
    gap: 14px;
  }
  p {
    max-width: 62ch;
    color: var(--mut);
  }
  ul {
    display: grid;
  }
</style>
