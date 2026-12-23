<script lang="ts">
  import JobLine from "../../app/ai/JobLine.svelte";
  import { JOBS } from "../../app/ai/jobs";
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
        starts_as,
      })),
    ),
  );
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
        note={now && !now.enabled
          ? "It is switched off, so nobody begins with it."
          : suited.length === 0
            ? "None here does this yet."
            : undefined}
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
