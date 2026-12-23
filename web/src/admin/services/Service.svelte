<script lang="ts">
  import { clockAt, meterOf, namedWeeks, PARTS, partsOf, unitOf } from "../../app/ai/meter";
  import { saysUsage } from "../../app/ai/service";
  import type { ServiceInfo } from "../../protocol/ServiceInfo";
  import type { ServiceMeter } from "../../protocol/ServiceMeter";
  import type { ServiceModel } from "../../protocol/ServiceModel";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Usage from "../../ui/Usage.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import Rows from "../Rows.svelte";
  import { GOOGLE_READS, KINDS, troubleOf } from "./kinds";

  type Props = {
    service: ServiceInfo;
    onchange: () => void;
    onremove: () => void;
    onadd: () => void;
    onmodel: (model: ServiceModel) => void;
    onremovemodel: (model: ServiceModel) => void;
  };

  let { service, onchange, onremove, onadd, onmodel, onremovemodel }: Props = $props();

  const { name, kind, base_url } = $derived(service.settings);
  // Only at first: it stays open while its models are picked.
  // svelte-ignore state_referenced_locally
  let open = $state(service.models.length === 0);

  /** What the service last said. An answer that failed leaves the one before. */
  let said = $state.raw<{ meter: ServiceMeter; at: string }>();
  let asking = $state(false);
  let silent = $state(false);
  const meter = $derived(said?.meter.type === "said" ? meterOf(said.meter.usage) : undefined);
  const painter = $derived(
    service.models.length > 0 &&
      service.models.every(({ settings }) => settings.purpose === "pictures"),
  );
  const counts = $derived(namedWeeks(service.weeks ?? []));
  const aloud = $derived(namedWeeks(service.spoken ?? []));
  const note = $derived(
    [
      meter?.note,
      ...(service.weeks
        ? [
            "This is what everyone used together in finished weeks, rounded up.",
            "With only a few people here, you may be able to guess who used what.",
          ]
        : [
            "InnKeeper shows how much is used once three people have joined.",
            "With fewer, it would show what one person does.",
          ]),
    ]
      .filter(Boolean)
      .join(" "),
  );

  /** Only on a press. A number that moves by itself would show that somebody is here. */
  async function ask() {
    asking = true;
    try {
      const answer = await desk.call(() => api.serviceMeter(service.id));
      silent = answer?.type === "failed";
      if (answer && !silent) said = { meter: answer, at: `at ${clockAt(new Date())}` };
    } catch {
      silent = true;
    }
    asking = false;
  }
</script>

<section aria-label={name}>
  <Usage
    {name}
    shares={meter?.shares}
    balance={meter?.balance}
    {counts}
    unit={unitOf(counts, painter)}
    span={counts.length === 1 ? "one week" : `${counts.length} weeks`}
    {note}
    asked={said?.at}
    onask={saysUsage(kind, base_url) ? ask : undefined}
    {asking}
    failed={silent}
    bind:open
  />
  {#if service.trouble}
    <Notice look="warning">
      {troubleOf(service.trouble)} This goes away with the next answer that works.
    </Notice>
  {/if}
  {#if aloud.some(({ count }) => count > 0)}
    <Usage
      name="{name}, read aloud"
      counts={aloud}
      unit={partsOf(aloud)}
      span={aloud.length === 1 ? "one week" : `${aloud.length} weeks`}
      note="{PARTS} This is what everyone used together in finished weeks, rounded up."
    />
  {/if}
  {#if open}
    <div class="more">
      <header>
        <p class="quiet">
          {base_url}<br />{KINDS[kind]}, {service.has_key ? "with a key" : "without a key"}
        </p>
        <div class="buttons">
          <Button small aria-label="Change {name}" onclick={onchange}>Change</Button>
          <Button small look="danger" aria-label="Remove {name}" onclick={onremove}>Remove</Button>
        </div>
      </header>
      {#if kind === "gemini"}<p class="quiet">{GOOGLE_READS}</p>{/if}
      {#if service.models.length}
        <Rows label="Models on {name}" items={service.models}>
          {#snippet row(model)}
            <span>{model.settings.name}</span>
            <span class="when">{model.settings.enabled ? "In use" : "Switched off"}</span>
            <Button
              small
              aria-label="Change {model.settings.name}"
              onclick={() => onmodel(model)}>Change</Button
            >
            <Button
              small
              aria-label="Remove {model.settings.name}"
              onclick={() => onremovemodel(model)}>Remove</Button
            >
          {/snippet}
        </Rows>
      {:else}
        <p>Nobody can use it yet, because it has no models here.</p>
      {/if}
      <div>
        <Button icon="add" aria-label="Add a model from {name}" onclick={onadd}>Add a model</Button>
      </div>
    </div>
  {/if}
</section>

<style>
  .more {
    display: grid;
    gap: 14px;
    padding: 10px 12px 18px;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 16px;
  }
  header > :first-child {
    flex: 1 1 260px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .buttons {
    display: flex;
    gap: 8px;
  }
  .quiet {
    color: var(--mut);
  }
</style>
