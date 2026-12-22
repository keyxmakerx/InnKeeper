<script lang="ts">
  import { onMount } from "svelte";
  import type { ServiceInfo } from "../../protocol/ServiceInfo";
  import type { ServiceModel } from "../../protocol/ServiceModel";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import Rows from "../Rows.svelte";
  import { words } from "../words";
  import Director from "./Director.svelte";
  import { GOOGLE_READS, KINDS } from "./kinds";
  import ModelForm from "./ModelForm.svelte";
  import ServiceForm from "./ServiceForm.svelte";

  type Doing =
    | { form: "service"; service?: ServiceInfo }
    | { form: "model"; service: ServiceInfo; model?: ServiceModel };

  let services = $state.raw<ServiceInfo[]>();
  let doing = $state.raw<Doing>();
  /** What the question is about: a service, or one model. */
  let removing = $state.raw<{ service: ServiceInfo } | { model: ServiceModel }>();
  const doomed = $derived(
    removing && ("model" in removing ? removing.model : removing.service).settings.name,
  );
  const loading = new Sending();
  const listed = $derived((services ?? []).map((service) => ({ service, ...service.settings })));

  const load = () =>
    loading.run(undefined, () => desk.call(async () => void (services = await api.services())));
  onMount(load);

  /** A service is of no use without a model, so that comes next. */
  async function savedService(added?: string) {
    await load();
    const service = services?.find(({ id }) => id === added);
    if (service) doing = { form: "model", service };
  }

  const done = () => (doing = undefined);

  /** Closed first, because the question for proof is a dialog too. */
  async function removeIt() {
    const it = removing;
    removing = undefined;
    if (!it) return;
    if ("model" in it) await remove(it.model.settings.name, () => api.removeModel(it.model.id));
    else await remove(it.service.settings.name, () => api.removeService(it.service.id));
  }

  async function switchOff({ id, settings }: ServiceModel) {
    removing = undefined;
    try {
      await desk.call(() => api.changeModel({ id, settings: { ...settings, enabled: false } }));
    } catch (error) {
      toast(words(error));
    }
    await load();
  }

  async function remove(name: string, work: () => Promise<void>) {
    try {
      const gone = await desk.call(async () => (await work(), true));
      if (gone) toast(`${name} is removed.`);
    } catch (error) {
      toast(words(error));
    }
    await load();
  }
</script>

<div class="top">
  <h1>AI services</h1>
  {#if services}
    <Button look="main" icon="add" onclick={() => (doing = { form: "service" })}>Add a service</Button>
  {/if}
</div>
<p class="quiet">
  Everyone who has joined can use the models here, at your cost. The service reads what they send it,
  and InnKeeper keeps none of it. People are asked before a new service reads their story.
</p>
{#if loading.problem}
  <Notice look="problem">{loading.problem}</Notice>
  <p><Button icon="retry" onclick={load}>Try again</Button></p>
{/if}
{#each listed as { service, name, kind, base_url } (service.id)}
  <section aria-label={name}>
    <header>
      <div>
        <h2>{name}</h2>
        <p class="quiet">
          {base_url}<br />{KINDS[kind]}, {service.has_key ? "with a key" : "without a key"}
        </p>
        {#if kind === "gemini"}<p class="quiet">{GOOGLE_READS}</p>{/if}
      </div>
      <div class="buttons">
        <Button
          small
          aria-label="Change {name}"
          onclick={() => (doing = { form: "service", service })}>Change</Button
        >
        <Button small look="danger" aria-label="Remove {name}" onclick={() => (removing = { service })}
          >Remove</Button
        >
      </div>
    </header>
    {#if service.models.length}
      <Rows label="Models on {name}" items={service.models}>
        {#snippet row(model)}
          <span>{model.settings.name}</span>
          <span class="when">{model.settings.enabled ? "In use" : "Switched off"}</span>
          <Button
            small
            aria-label="Change {model.settings.name}"
            onclick={() => (doing = { form: "model", service, model })}>Change</Button
          >
          <Button
            small
            aria-label="Remove {model.settings.name}"
            onclick={() => (removing = { model })}>Remove</Button
          >
        {/snippet}
      </Rows>
    {:else}
      <p>Nobody can use it yet, because it has no models here.</p>
    {/if}
    <div>
      <Button
        icon="add"
        aria-label="Add a model from {name}"
        onclick={() => (doing = { form: "model", service })}>Add a model</Button
      >
    </div>
  </section>
{:else}
  {#if services}
    <p>None yet. Until you add one, people can only use an AI service of their own.</p>
  {:else if !loading.problem}
    <p>Opening…</p>
  {/if}
{/each}

{#if services}<Director {services} changed={load} />{/if}

{#if doing?.form === "service"}
  <ServiceForm service={doing.service} onclose={done} saved={savedService} />
{:else if doing?.form === "model"}
  <ModelForm service={doing.service} model={doing.model} onclose={done} saved={load} />
{/if}

<Dialog
  title="Remove {doomed}?"
  open={removing !== undefined}
  onclose={() => (removing = undefined)}
>
  {#if removing && "model" in removing}
    <p>
      Stories that use it ask for another model, also if you add it again later.
      {#if removing.model.settings.enabled}To stop its use for a while, switch it off instead.{/if}
    </p>
  {:else}
    <p>Its key and its models go too. Stories that use them ask for another model.</p>
  {/if}
  {#snippet actions()}
    <Button onclick={() => (removing = undefined)}>Keep</Button>
    {#if removing && "model" in removing && removing.model.settings.enabled}
      {@render offButton(removing.model)}
    {/if}
    <Button look="danger" onclick={removeIt}>Remove</Button>
  {/snippet}
</Dialog>

{#snippet offButton(model: ServiceModel)}
  <Button onclick={() => switchOff(model)}>Switch it off</Button>
{/snippet}

<style>
  .top,
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 16px;
  }
  /* Each service on a surface of its own, like a Panel, with its buttons in the title's line. */
  section {
    display: grid;
    gap: 14px;
    padding: 20px 22px 22px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--panel);
  }
  h2 {
    font-size: 23px;
  }
  @media (max-width: 640px) {
    section {
      padding: 16px 16px 18px;
    }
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
