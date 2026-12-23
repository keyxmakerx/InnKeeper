<script lang="ts">
  import { untrack } from "svelte";
  import type { OwnUse } from "../../protocol/OwnUse";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Panel from "../../ui/Panel.svelte";
  import Select from "../../ui/Select.svelte";
  import Usage from "../../ui/Usage.svelte";
  import { NAME } from "../assistant/name";
  import HowItWrites from "./HowItWrites.svelte";
  import type { Models, MyService } from "./mine.svelte";
  import { limitsUsed } from "./index";
  import { clockAt, limitsHere, PARTS, partsOf, unitOf } from "./meter";
  import type { ModelInfo } from "./own";
  import { explain } from "./problem";
  import ServiceForm from "./ServiceForm.svelte";
  import ServiceRow from "./ServiceRow.svelte";
  import { aloudKey, offeredKey, ownKey, type Uses } from "./uses.svelte";

  let { models, uses }: { models: Models; uses: Uses } = $props();

  const DOES = { chat: "", decisions: ", only directs scenes", pictures: ", makes pictures", speech: ", reads aloud" };

  let adding = $state(false);
  /** The offered model whose settings are open. */
  let setting = $state<string>();
  /** The offered model whose details are open. */
  let shown = $state<string>();
  let added = $state.raw<{ id: string; seen: ModelInfo[] }>();

  let limits = $state.raw<{ use: OwnUse; at: string }>();
  let asking = $state(false);
  let silent = $state(false);
  const shares = $derived(limits ? limitsHere(limits.use) : []);

  async function askLimits() {
    asking = true;
    try {
      limits = { use: await limitsUsed(), at: `at ${clockAt(new Date())}` };
      silent = false;
    } catch {
      silent = true;
    }
    asking = false;
  }
  // Limits are about these models only.
  const shared = $derived(models.offered.length > 0);
  $effect(() => {
    if (shared) void untrack(askLimits);
  });

  // A model's name can hold anything, so its place in the list is the value.
  const current = $derived(models.choices.findIndex(({ ref }) => ref === models.default));
  const options = $derived([
    ...(current < 0 ? [{ value: "-1", label: "Pick a model", disabled: true }] : []),
    ...models.choices.map(({ name, service }, at) => ({
      value: String(at),
      label: `${name}, ${service}`,
    })),
  ]);

  const forKeeper = $derived(models.choices.findIndex(({ ref }) => ref === models.keeper));
  const keeperOptions = $derived([
    { value: "-1", label: "The default model" },
    ...options.filter(({ value }) => value !== "-1"),
  ]);

  function add(service: MyService, seen: ModelInfo[]) {
    // With a single model there is nothing to pick.
    models.put(seen.length === 1 ? { ...service, models: seen } : service);
    added = { id: service.id, seen };
    adding = false;
  }
</script>

<div class="page">
  <h1>AI services</h1>
  <p class="intro">
    An AI writes the replies in your stories. Whoever runs it can read what is sent to it, so pick
    one you trust. Your browser talks to your own services directly, and nothing of that passes
    through this server.
  </p>

  {#if models.unsaved}
    <Notice look="problem">The last change could not be saved. Reload the page and try again.</Notice>
  {/if}

  {#if models.choices.length > 0}
    <div class="default">
      <Select
        label="Default model"
        hint="Used wherever you have not picked another."
        {options}
        value={String(current)}
        onchange={(event) => {
          const choice = models.choices[Number(event.currentTarget.value)];
          if (choice) models.setDefault(choice.ref);
        }}
      />
      {#if models.choices.length > 1}
        <Select
          label="{NAME}’s model"
          hint="For the assistant behind the lamp. You can also change it in its window."
          options={keeperOptions}
          value={String(forKeeper)}
          onchange={(event) => models.setKeeper(models.choices[Number(event.currentTarget.value)]?.ref ?? null)}
        />
      {/if}
    </div>
  {/if}

  <Panel
    title="Your own"
    icon="key"
    line="An account you have, such as OpenRouter, or a program on this computer, such as Ollama."
  >
    {#if models.unreadable > 0}
      <Notice look="warning">
        {models.unreadable === 1 ? "One service" : `${models.unreadable} services`} could not be opened
        in this browser. Reload the page. If that does not help, add it again.
      </Notice>
    {/if}
    {#if models.services.length > 0}
      <div class="list">
        {#each models.services as service (service.id)}
          <ServiceRow
            {service}
            counts={uses.of(ownKey(service.id))}
            aloud={uses.of(aloudKey(ownKey(service.id)))}
            seen={added?.id === service.id ? added.seen : undefined}
            onchange={(next) => {
              if (next.id === service.id) return models.put(next);
              models.move(service.id, next);
              added = undefined;
            }}
            onremove={() => models.remove(service.id)}
            tuning={(model) => models.tuningOf({ service: { own: service.id }, model })}
            ontune={(model, tuning) => models.tune({ service: { own: service.id }, model }, tuning)}
          />
        {/each}
      </div>
    {/if}
    {#if adding}
      <div class="new">
        <h3>Add a service</h3>
        <ServiceForm onsave={add} oncancel={() => (adding = false)} />
      </div>
    {:else if models.ready}
      <div>
        <Button
          look={models.choices.length === 0 ? "main" : "plain"}
          icon="add"
          onclick={() => (adding = true)}
        >
          Add a service
        </Button>
      </div>
    {/if}
  </Panel>

  <Panel title="Offered by this server" icon="house">
    {#if models.offerProblem}
      <Notice look="warning">{explain(models.offerProblem)}</Notice>
    {:else if models.offered.length === 0}
      <p class="quiet">Whoever runs this server has not offered any.</p>
    {:else}
      <p class="quiet">
        These work on all your devices. What you send passes through this server on the way and is
        not kept here. InnKeeper shows whoever runs this server how much is used in all, never who
        used it. With only a few people here, they may guess.
      </p>
      {#if shares.length > 0 || silent}
        <p class="quiet">
          While a daily limit is on, the server keeps today’s count. Whoever runs it could look that
          up. It is deleted the next day.
        </p>
      {/if}
      {#if shares.length > 0}
        <div class="list">
          <Usage
            name="Your daily limit"
            {shares}
            asked={limits?.at}
            onask={askLimits}
            {asking}
            failed={silent}
          />
        </div>
      {/if}
      <ul class="list">
        {#each models.offered as model (model.id)}
          {const ref = $derived({ service: { global: model.reader }, model: model.id })}
          {const speaks = $derived(model.purpose === "speech")}
          {const key = $derived(offeredKey(model.id))}
          {const counts = $derived(uses.of(speaks ? aloudKey(key) : key))}
          <li aria-label={model.name}>
            <Usage
              name={model.name}
              {counts}
              unit={speaks ? partsOf(counts) : unitOf(counts, model.purpose === "pictures")}
              note="{speaks ? `${PARTS} ` : ''}This is your own use. InnKeeper shows it to nobody else."
              bind:open={() => shown === model.id, (open) => (shown = open ? model.id : undefined)}
            />
            {#if shown === model.id}
              <div class="more">
                <p class="quiet">
                  {model.service_name}{DOES[model.purpose]}{model.local ? ", run by whoever runs this server" : ""}
                </p>
                {#if model.purpose === "chat"}
                  <Button
                    small
                    aria-label="How it writes: {model.name}"
                    aria-expanded={setting === model.id}
                    onclick={() => (setting = setting === model.id ? undefined : model.id)}
                  >
                    How it writes
                  </Button>
                  {#if setting === model.id}
                    <div class="setup">
                      <HowItWrites
                        target={{ global: model }}
                        context={model.context_tokens}
                        tuning={models.tuningOf(ref)}
                        onchange={(tuning) => models.tune(ref, tuning)}
                      />
                    </div>
                  {/if}
                {/if}
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </Panel>
</div>

<style>
  .page {
    display: grid;
    gap: 22px;
    max-width: 760px;
  }
  .intro {
    max-width: 62ch;
    margin-top: -10px;
  }
  .default {
    display: grid;
    gap: 20px;
    max-width: 480px;
  }
  .new {
    display: grid;
    gap: 16px;
    padding-top: 16px;
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .new h3 {
    font-size: 22px;
  }
  .quiet {
    color: var(--mut);
  }
  .setup {
    flex-basis: 100%;
    padding: 8px 0 12px;
  }
  .list {
    min-width: 0;
    padding: 4px;
    background: var(--panel);
    border-radius: 16px;
  }
  .list > :global(* + *) {
    border-top: 1px solid color-mix(in srgb, var(--line) 60%, #0000);
  }
  .more {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    padding: 8px 12px 14px;
    overflow-wrap: anywhere;
  }
</style>
