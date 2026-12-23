<script lang="ts">
  import { onMount } from "svelte";
  import type { ModelPurpose } from "../../protocol/ModelPurpose";
  import type { ServiceInfo } from "../../protocol/ServiceInfo";
  import type { ServiceModel } from "../../protocol/ServiceModel";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import SearchField from "../../ui/SearchField.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import PictureSetup from "../../app/ai/PictureSetup.svelte";
  import { decidesPictures, purposesAt } from "../../app/ai/service";
  import Rows from "../Rows.svelte";
  import { type Found, isMapleHelper, isVoiceHelper, MAPLE_GUIDE, PURPOSES, TROUBLE, VOICES_GUIDE } from "./kinds";

  type Props = {
    service: ServiceInfo;
    /** The one to change. Without it, this adds one. */
    model?: ServiceModel;
    onclose: () => void;
    saved: () => void;
  };

  /** OpenRouter has hundreds. */
  const SHOWN = 40;

  let { service, model, onclose, saved }: Props = $props();
  const id = $props.id();
  // The dialog is made anew each time it opens, so the first values are enough.
  // svelte-ignore state_referenced_locally
  const before = model?.settings;
  // svelte-ignore state_referenced_locally
  const uses = purposesAt(service.settings.kind, service.settings.base_url);
  // svelte-ignore state_referenced_locally
  const purposes = PURPOSES[service.settings.kind].filter(({ value }) => uses.includes(value));
  const decides = $derived(
    decidesPictures(service.settings.kind, service.settings.base_url),
  );
  let open = $state(true);
  let choosing = $state(!before);
  let found = $state.raw<readonly Found[]>();
  let trouble = $state<string>();
  /** Nothing answers where one of our own helpers should be: its name, and how to switch it on. */
  let helperOff = $state.raw<{ name: string; guide: string }>();
  const helper = (address: string) => {
    if (isMapleHelper(address)) return { name: "Maple's helper", guide: MAPLE_GUIDE };
    return isVoiceHelper(address) ? { name: "The voice helper", guide: VOICES_GUIDE } : undefined;
  };
  let search = $state("");

  let theirs = $state(before?.model ?? "");
  let name = $state(before?.name ?? "");
  let purpose = $state<ModelPurpose>(before?.purpose ?? purposes[0]!.value);
  let setup = $state.raw(before?.picture_setup ?? null);
  let context = $state(String(before?.context_tokens ?? ""));
  let explicit = $state(before?.explicit_allowed ?? false);
  let tools = $state(before?.tools ?? false);
  let enabled = $state(before?.enabled ?? true);

  const asking = new Sending();
  const sending = new Sending({
    conflict: "This service already has that model here.",
    bad_request:
      "The server cannot use this. A NanoGPT or OpenRouter model whose name contains :memory or :online keeps the text or passes it on, and so does any Lebrel model whose name does not begin with lebrel/. They cannot be offered.",
  });
  const matching = $derived.by(() => {
    const words = search.trim().toLowerCase().split(/\s+/);
    const taken = new Set(service.models.map(({ settings }) => settings.model));
    return (found ?? [])
      .filter((one) => !taken.has(one.model))
      .filter((one) => words.every((w) => `${one.name} ${one.model}`.toLowerCase().includes(w)))
      .map((one) => ({ id: one.model, ...one }));
  });

  const ask = () =>
    asking.run(undefined, async () => {
      trouble = undefined;
      helperOff = undefined;
      const answer = await desk.call(() => api.availableModels(service.id));
      if (answer?.type === "found") found = answer.models;
      else if (answer) {
        trouble = TROUBLE[answer.code];
        helperOff = answer.code === "unreachable" ? helper(service.settings.base_url) : undefined;
      }
    });
  onMount(() => {
    if (choosing) void ask();
  });

  function choose(one?: Found) {
    theirs = one?.model ?? "";
    // Longer names are cut, because the server takes 60 characters.
    name = one?.name.slice(0, 60) ?? "";
    purpose = one?.purpose ?? purposes[0]!.value;
    context = String(one?.context_tokens ?? "");
    choosing = false;
  }

  /** Without a workflow, ComfyUI could make nothing. */
  let lacking = $state(false);

  async function save() {
    lacking = service.settings.kind === "comfyui" && !setup?.workflow;
    if (lacking) return;
    const settings = {
      model: theirs,
      name,
      purpose,
      context_tokens: Number(context) || null,
      explicit_allowed: explicit,
      tools,
      enabled,
      picture_setup: purpose === "pictures" ? setup : null,
    };
    const worked = await desk.call(async () => {
      if (model) await api.changeModel({ id: model.id, settings });
      else await api.addModel({ service: service.id, settings });
      return true;
    });
    if (!worked) return;
    saved();
    open = false;
  }
</script>

<Dialog
  title={choosing ? `Models on ${service.settings.name}` : model ? "Change this model" : "Offer this model"}
  bind:open
  {onclose}
>
  {#if choosing}
    <div class="inside">
      {#if asking.busy}
        <p role="status">Asking {service.settings.name} what it has…</p>
      {:else if trouble || asking.problem}
        <Notice look="problem" title="{service.settings.name} gave no list">
          {#if helperOff}
            {helperOff.name} is not switched on.
            <a href={helperOff.guide} target="_blank" rel="noreferrer">How to switch it on</a>
          {:else}
            {trouble ?? asking.problem}
          {/if}
        </Notice>
        <p><Button icon="retry" onclick={ask}>Ask again</Button></p>
      {:else if found}
        <SearchField label="Search models" bind:value={search} />
        <Rows label="Models" items={matching.slice(0, SHOWN)}>
          {#snippet row(one)}
            <span class="name">
              {one.name}{#if one.name !== one.model}<small>{one.model}</small>{/if}
            </span>
            <Button small aria-label="Choose {one.name}" onclick={() => choose(one)}>Choose</Button>
          {/snippet}
        </Rows>
        {#if !matching.length}
          <p>{found.length ? "No other model fits that." : "It has no models yet."}</p>
        {:else if matching.length > SHOWN}
          <p>And {matching.length - SHOWN} more. Search to find them.</p>
        {/if}
      {/if}
    </div>
  {:else}
    <form {id} class="inside" onsubmit={(event) => sending.run(event, save)}>
      {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
      <TextField
        label="Name people see"
        maxlength={60}
        autocomplete="off"
        required
        bind:value={name}
      />
      <TextField
        label="Name at the service"
        hint="Exactly as {service.settings.name} writes it."
        maxlength={200}
        autocomplete="off"
        spellcheck={false}
        required
        bind:value={theirs}
      />
      {#if purposes.length > 1}
        <Select
          label="What it does"
          hint="One for directing scenes writes nothing. It only picks who speaks next."
          options={purposes}
          bind:value={purpose}
        />
      {/if}
      {#if purpose === "pictures" && !decides}
        <PictureSetup
          kind={service.settings.kind}
          {setup}
          read={(graph) => desk.call(() => api.readWorkflow(graph))}
          shared
          onchange={(next) => (setup = next)}
        />
        {#if lacking}<Notice look="problem">Paste a workflow first.</Notice>{/if}
      {/if}
      {#if purpose !== "pictures" && purpose !== "speech"}
        <TextField
          label="How much it can read at once"
          hint="In tokens, such as 32768. Leave it empty if you don’t know."
          inputmode="numeric"
          pattern="[1-9][0-9]{'{0,8}'}"
          title="A whole number"
          autocomplete="off"
          bind:value={context}
        />
      {/if}
      <div>
        <Switch
          look="box"
          label="Explicit stories are allowed"
          hint="Check the service’s own rules. A program you run yourself has none."
          bind:checked={explicit}
        />
        {#if purpose === "chat"}
          <Switch
            look="box"
            label="It can use tools"
            hint="The assistant needs this. The service’s page about the model says so."
            bind:checked={tools}
          />
        {/if}
        <Switch look="box" label="People can use it now" bind:checked={enabled} />
      </div>
    </form>
  {/if}
  {#snippet actions()}
    <Button onclick={() => (open = false)}>Cancel</Button>
    {#if choosing}
      <Button onclick={() => choose()}>Type a name instead</Button>
    {:else}
      <Button look="main" type="submit" form={id} busy={sending.busy}>
        {model ? "Save" : "Offer it"}
      </Button>
    {/if}
  {/snippet}
</Dialog>

<style>
  .inside {
    display: grid;
    gap: 16px;
    align-content: start;
  }
  .name {
    flex: 1;
    min-width: 0;
  }
  small {
    display: block;
    color: var(--mut);
  }
</style>
