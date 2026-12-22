<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Select from "../../ui/Select.svelte";
  import { NAME } from "../assistant/name";
  import HowItWrites from "./HowItWrites.svelte";
  import type { Models, MyService } from "./mine.svelte";
  import type { ModelInfo } from "./own";
  import { explain } from "./problem";
  import ServiceForm from "./ServiceForm.svelte";
  import ServiceRow from "./ServiceRow.svelte";

  let { models }: { models: Models } = $props();

  const DOES = { chat: "", decisions: ", only directs scenes", pictures: ", makes pictures" };

  let adding = $state(false);
  /** The offered model whose settings are open. */
  let setting = $state<string>();
  let added = $state.raw<{ id: string; seen: ModelInfo[] }>();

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

  <section aria-labelledby="own-services">
    <h2 id="own-services">Your own</h2>
    {#if models.unreadable > 0}
      <Notice look="warning">
        {models.unreadable === 1 ? "One service" : `${models.unreadable} services`} could not be opened
        in this browser. Reload the page. If that does not help, add it again.
      </Notice>
    {/if}
    {#each models.services as service (service.id)}
      <ServiceRow
        {service}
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
    {#if adding}
      <div class="new">
        <h3>Add a service</h3>
        <ServiceForm onsave={add} oncancel={() => (adding = false)} />
      </div>
    {:else if models.ready}
      {#if models.services.length === 0}
        <p>
          Use an account you have, such as OpenRouter, or a program on this computer, such as Ollama.
        </p>
      {/if}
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
  </section>

  <section aria-labelledby="offered-models">
    <h2 id="offered-models">Offered by this server</h2>
    {#if models.offerProblem}
      <Notice look="warning">{explain(models.offerProblem)}</Notice>
    {:else if models.offered.length === 0}
      <p class="quiet">Whoever runs this server has not offered any.</p>
    {:else}
      <p class="quiet">
        These work on all your devices. What you send passes through this server on the way and is
        not kept here.
      </p>
      <ul>
        {#each models.offered as model (model.id)}
          {const ref = $derived({ service: { global: model.reader }, model: model.id })}
          <li>
            <strong>{model.name}</strong>
            <span class="quiet">
              {model.service_name}{DOES[model.purpose]}{model.local ? ", run by whoever runs this server" : ""}
            </span>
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
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</div>

<style>
  .page {
    display: grid;
    gap: 32px;
    max-width: 760px;
  }
  .intro {
    max-width: 62ch;
    margin-top: -20px;
  }
  section {
    display: grid;
    gap: 14px;
  }
  .default {
    display: grid;
    gap: 20px;
    max-width: 480px;
  }
  .new {
    display: grid;
    gap: 16px;
    padding: 18px 20px 20px;
    border-radius: var(--r);
    background: var(--panel);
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
  li {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 12px;
    padding: 9px 0;
    border-top: 1px solid var(--line);
    overflow-wrap: anywhere;
  }
</style>
