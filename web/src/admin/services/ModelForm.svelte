<script lang="ts">
  import { onMount } from "svelte";
  import type { ModelPurpose } from "../../protocol/ModelPurpose";
  import type { ServiceInfo } from "../../protocol/ServiceInfo";
  import type { ServiceModel } from "../../protocol/ServiceModel";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import PictureSetup from "../../app/ai/PictureSetup.svelte";
  import { NAME } from "../../app/assistant/name";
  import { decidesPictures, purposesAt } from "../../app/ai/service";
  import ExplicitBox from "./ExplicitBox.svelte";
  import ForSeveral from "./ForSeveral.svelte";
  import { type Found, isMapleHelper, isVoiceHelper, MAPLE_GUIDE, PURPOSES, TROUBLE, VOICES_GUIDE } from "./kinds";
  import ModelList from "./ModelList.svelte";
  import { type ForAll, offerAll, REFUSED, type Refusal, shortName } from "./offer";

  type Props = {
    service: ServiceInfo;
    /** The one to change. Without it, this adds one. */
    model?: ServiceModel;
    onclose: () => void;
    saved: () => void;
  };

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
  /** The list, the settings of one model, or a few settings for several. */
  let step = $state<"list" | "one" | "several">(before ? "one" : "list");
  let found = $state.raw<readonly Found[]>();
  let trouble = $state<string>();
  /** Nothing answers where one of our own helpers should be: its name, and how to switch it on. */
  let helperOff = $state.raw<{ name: string; guide: string }>();
  const title = $derived.by(() => {
    if (step === "list") return `Models on ${service.settings.name}`;
    if (step === "several") return `Offer ${counted(several.length)}`;
    return model ? "Change this model" : "Offer this model";
  });
  const counted = (many: number) => (many === 1 ? "1 model" : `${many} models`);
  const helper = (address: string) => {
    if (isMapleHelper(address)) return { name: "Maple's helper", guide: MAPLE_GUIDE };
    return isVoiceHelper(address) ? { name: "The voice helper", guide: VOICES_GUIDE } : undefined;
  };
  /** By their names at the service. */
  let ticked = $state.raw<readonly string[]>([]);
  let forAll = $state<ForAll>({ explicit: false, tools: false, enabled: true });
  let refused = $state.raw<readonly Refusal[]>([]);
  /** How many went in with the last press. */
  let done = $state(0);
  // svelte-ignore state_referenced_locally
  let taken = $state.raw<readonly string[]>(service.models.map(({ settings }) => settings.model));
  const left = $derived((found ?? []).filter((one) => !taken.includes(one.model)));
  const several = $derived(left.filter((one) => ticked.includes(one.model)));

  let theirs = $state(before?.model ?? "");
  let name = $state(before?.name ?? "");
  let purpose = $state<ModelPurpose>(before?.purpose ?? purposes[0]!.value);
  let setup = $state.raw(before?.picture_setup ?? null);
  let context = $state(String(before?.context_tokens ?? ""));
  let explicit = $state(before?.explicit_allowed ?? false);
  let tools = $state(before?.tools ?? false);
  let enabled = $state(before?.enabled ?? true);
  /** What the list says about tools. Null: nothing. */
  let said = $state<boolean | null>();

  const asking = new Sending();
  const sending = new Sending(REFUSED);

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
    if (step === "list") void ask();
  });

  function choose(one?: Found) {
    theirs = one?.model ?? "";
    name = shortName(one?.name ?? "");
    purpose = one?.purpose ?? purposes[0]!.value;
    context = String(one?.context_tokens ?? "");
    said = one?.tools;
    tools = one?.tools ?? false;
    show("one");
  }

  function show(next: typeof step) {
    sending.problem = undefined;
    refused = [];
    step = next;
  }

  async function offerSeveral() {
    done = 0;
    refused = [];
    try {
      refused = await offerAll(
        several,
        forAll,
        (settings) => desk.call(() => api.addModel({ service: service.id, settings })),
        ({ model }) => {
          done += 1;
          taken = [...taken, model];
          ticked = ticked.filter((one) => one !== model);
        },
      );
    } finally {
      if (done) saved();
    }
    if (!several.length) open = false;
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
    taken = [...taken, theirs];
    ticked = ticked.filter((one) => one !== theirs);
    // What is ticked still waits in the list.
    if (ticked.length) show("list");
    else open = false;
  }
</script>

<Dialog {title} bind:open {onclose}>
  {#if step === "list"}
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
        <ModelList
          models={left}
          {ticked}
          single={service.settings.kind === "comfyui"}
          ontick={(next) => (ticked = next)}
          onchoose={choose}
        />
      {/if}
    </div>
  {:else if step === "several"}
    <form {id} class="inside" onsubmit={(event) => sending.run(event, offerSeveral)}>
      {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
      <ForSeveral
        models={several}
        service={service.settings.name}
        bind:all={forAll}
        {done}
        {refused}
      />
    </form>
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
        <ExplicitBox bind:checked={explicit} />
        {#if purpose === "chat"}
          <Switch
            look="box"
            label="It can use tools"
            hint="{NAME}, the assistant, needs this to find and open things. {said === null
              ? 'The service’s list does not say whether it can. Its page about the model may.'
              : 'The service’s page about the model says so.'}"
            bind:checked={tools}
          />
        {/if}
        <Switch look="box" label="People can use it now" bind:checked={enabled} />
      </div>
    </form>
  {/if}
  {#snippet actions()}
    {#if step === "several" || (step === "one" && ticked.length > 0)}
      <Button onclick={() => show("list")}>Back</Button>
    {:else}
      <Button onclick={() => (open = false)}>Cancel</Button>
    {/if}
    {#if step === "list"}
      <Button onclick={() => choose()}>Type a name instead</Button>
      {#if several.length > 0}
        <Button look="main" onclick={() => show("several")}>Offer {counted(several.length)}</Button>
      {/if}
    {:else}
      <Button look="main" type="submit" form={id} busy={sending.busy}>
        {model ? "Save" : step === "one" ? "Offer it" : "Offer them"}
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
</style>
