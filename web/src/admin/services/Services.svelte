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
  import { words } from "../words";
  import Director from "./Director.svelte";
  import ModelForm from "./ModelForm.svelte";
  import Service from "./Service.svelte";
  import ServiceForm from "./ServiceForm.svelte";
  import Starting from "./Starting.svelte";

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
  const listed = $derived(services ?? []);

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
<div class="cols">
  <div>
    {#if listed.length > 0}
      <div class="list">
        {#each listed as service (service.id)}
          <Service
            {service}
            onchange={() => (doing = { form: "service", service })}
            onremove={() => (removing = { service })}
            onadd={() => (doing = { form: "model", service })}
            onmodel={(model) => (doing = { form: "model", service, model })}
            onremovemodel={(model) => (removing = { model })}
          />
        {/each}
      </div>
    {:else}
      {#if services}
        <p>None yet. Until you add one, people can only use an AI service of their own.</p>
      {:else if !loading.problem}
        <p>Opening…</p>
      {/if}
    {/if}
  </div>
  {#if services}
    <div class="jobs"><Starting {services} changed={load} /></div>
    <Director {services} changed={load} />
  {/if}
</div>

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
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 16px;
  }
  .list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
  .list > :global(*) {
    min-width: 0;
    padding: 6px;
    border-radius: var(--r-big);
    background: var(--panel);
  }
  /* The long list of jobs beside both others. */
  @media (min-width: 1060px) {
    .cols {
      grid-template-rows: auto 1fr;
    }
    .jobs {
      grid-row: 1 / span 2;
      grid-column: 2;
    }
  }
  .quiet {
    color: var(--mut);
  }
</style>
