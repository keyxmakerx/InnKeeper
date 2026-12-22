<script lang="ts">
  import type { DirectorTime } from "../../protocol/DirectorTime";
  import type { ServiceInfo } from "../../protocol/ServiceInfo";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Select from "../../ui/Select.svelte";
  import * as api from "../api";
  import Command from "../Command.svelte";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import Rows from "../Rows.svelte";
  import { CONTAINER, onTime, TROUBLE } from "./kinds";

  let { services, changed }: { services: ServiceInfo[]; changed: () => void } = $props();

  const directors = $derived(
    services.flatMap((service) =>
      service.models
        .filter(({ settings }) => settings.purpose === "decisions")
        .map(({ id, settings }) => ({ id, name: settings.name, on: service.settings.name })),
    ),
  );
  /** Offered already, as this container or at its address. */
  const containerName = $derived(
    services.find(({ settings }) => settings.base_url === CONTAINER)?.settings.name,
  );
  const added = $derived(containerName !== undefined);
  let runs = $state("processor");
  const lines = $derived(
    [
      "COMPOSE_FILE=compose.yaml:compose.director.yaml",
      runs === "graphics"
        ? "COMPOSE_PROFILES=scene-director-vulkan"
        : "COMPOSE_PROFILES=scene-director",
    ].join("\n"),
  );

  /** What was timed last. Without a model, it was the container. */
  let timed = $state.raw<{ model?: string; name: string; time: DirectorTime }>();
  const measured = $derived(
    timed?.time.type === "chose" ? onTime(timed.time.milliseconds) : undefined,
  );
  const timing = new Sending({ not_found: "This model is gone. Reload the page." });
  const adding = new Sending({ conflict: "It is offered already. Reload the page." });

  const time = (name: string, model?: string) =>
    timing.run(undefined, async () => {
      timed = undefined;
      const answer = await desk.call(() => api.timeDirector(model ?? null));
      if (answer) timed = { name, time: answer, ...(model && { model }) };
    });

  const add = () =>
    adding.run(undefined, async () => {
      if (!(await desk.call(async () => (await api.addDirector(), true)))) return;
      timed = undefined;
      changed();
    });
</script>

<section aria-labelledby="director">
  <h2 id="director">Scene director</h2>
  <p>
    A small AI that only decides who speaks next and when a scene has ended. It writes nothing. The
    app works without it: the model that writes the story then decides that too.
  </p>
  {#if directors.length}
    <Rows label="Models that direct scenes" items={directors}>
      {#snippet row(one)}
        <span>{one.name}</span>
        <span class="when">{one.on}</span>
        <Button
          small
          aria-label="Time it: {one.name}"
          busy={timing.busy}
          onclick={() => time(one.name, one.id)}>Time it</Button
        >
      {/snippet}
    </Rows>
  {/if}
  {#if added}
    <p class="quiet">
      If you switch its container off, remove the service “{containerName}” above too. Otherwise
      InnKeeper goes on sending scenes to that address.
    </p>
  {:else}
    <h3>Run one on this server</h3>
    <Select
      label="What should it run on?"
      options={[
        { value: "processor", label: "The processor" },
        { value: "graphics", label: "The graphics chip, through Vulkan (Linux, usually faster)" },
      ]}
      bind:value={runs}
    />
    <ol>
      <li>
        <p>Put these lines into the file <code>.env</code> beside <code>compose.yaml</code>:</p>
        <Command text={lines} what="Copy the lines" />
      </li>
      {#if runs === "graphics"}
        <li>
          <p>
            Run this on the server, and add a line <code>INNKEEPER_RENDER_GROUP=</code> with the number
            it prints:
          </p>
          <Command text="stat -c %g /dev/dri/renderD128" />
        </li>
      {/if}
      <li>
        <p>
          Start InnKeeper again. The first time, this downloads the model, about 1 GB. It needs Docker
          28 or newer and up to 3 GB of memory.
        </p>
        <Command text="docker compose up -d" />
      </li>
      <li>
        <p>Then see whether it answers.</p>
        <Button busy={timing.busy} onclick={() => time("Scene director")}>Look for it</Button>
      </li>
    </ol>
    <p class="quiet">
      The model is d1-2B by Liquid AI. Its licence, the LFM Open License 1.0, is not open source:
      companies with a yearly revenue of 10 million dollars or more may not use it commercially.
    </p>
  {/if}
  <div role="status" class="result">
    {#if timing.busy}
      <p>Asking it about a made-up scene. This takes up to 30 seconds.</p>
    {:else if timed?.time.type === "chose"}
      <Notice look={measured?.slow ? "warning" : "info"} title="{timed.name} works"
        >{measured?.said}</Notice
      >
    {:else if timed?.time.type === "failed"}
      <Notice look="problem" title="No choice from {timed.name}">
        {timed.model || timed.time.code !== "unreachable"
          ? TROUBLE[timed.time.code]
          : "Nothing answers yet. If you have just started it, the download may still be running. “docker compose ps” shows what it does."}
      </Notice>
    {/if}
  </div>
  {#if timing.problem}<Notice look="problem">{timing.problem}</Notice>{/if}
  {#if adding.problem}<Notice look="problem">{adding.problem}</Notice>{/if}
  {#if !added && timed && !timed.model && timed.time.type === "chose"}
    <div><Button look="main" busy={adding.busy} onclick={add}>Let everyone use it</Button></div>
  {/if}
</section>

<style>
  section,
  ol,
  li {
    display: grid;
    gap: 14px;
  }
  ol {
    padding-left: 22px;
    list-style: decimal;
  }
  li {
    display: list-item;
  }
  li > :global(* + *) {
    margin-top: 10px;
  }
  .result:empty {
    display: none;
  }
  .quiet {
    color: var(--mut);
  }
</style>
