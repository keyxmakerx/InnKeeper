<script lang="ts">
  import type { ServiceInfo } from "../../protocol/ServiceInfo";
  import type { ServiceKeyChange } from "../../protocol/ServiceKeyChange";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import { isMapleHelper, MAPLE_GUIDE, PRESETS, VOICES_GUIDE } from "./kinds";

  type Props = {
    /** The one to change. Without it, this adds one. */
    service?: ServiceInfo;
    onclose: () => void;
    /** Gets the id of a service that was added. */
    saved: (added?: string) => void;
  };

  let { service, onclose, saved }: Props = $props();
  const id = $props.id();
  // The dialog is made anew each time it opens, so the first values are enough.
  // svelte-ignore state_referenced_locally
  const before = service?.settings;
  let open = $state(true);
  let preset = $state<string>(PRESETS[0].value);
  let name = $state(before?.name ?? PRESETS[0].name);
  let address = $state(before?.base_url ?? PRESETS[0].base_url);
  let key = $state("");
  let noKey = $state(false);
  const chosen = $derived(PRESETS.find(({ value }) => value === preset) ?? PRESETS[0]);
  const sending = new Sending({
    bad_request:
      "The server cannot use this. The address must start with https://, or with http:// if it is in your own network. After a new address the key must be entered again. OpenRouter, RedPill and NanoGPT work only in the OpenAI format, because InnKeeper cannot ask them to keep nothing in another one.",
  });

  function fill() {
    name = chosen.name;
    address = chosen.base_url;
  }

  function keyChange(): ServiceKeyChange {
    if (noKey) return { type: "remove" };
    return key ? { type: "set", key } : { type: "keep" };
  }

  async function save() {
    const settings = { name, kind: before?.kind ?? chosen.kind, base_url: address };
    if (service) {
      const change = { id: service.id, settings, key: keyChange() };
      if (!(await desk.call(async () => (await api.changeService(change), true)))) return;
      saved();
    } else {
      const added = await desk.call(() => api.addService({ settings, key: key || null }));
      if (!added) return;
      saved(added.id);
    }
    open = false;
  }
</script>

<Dialog title={service ? "Change this service" : "Add an AI service"} bind:open {onclose}>
  <form {id} onsubmit={(event) => sending.run(event, save)}>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    {#if !service}
      <Select
        label="Which one?"
        options={PRESETS}
        hint={"about" in chosen ? chosen.about : undefined}
        bind:value={preset}
        onchange={fill}
      />
      {#if preset === "maple" || preset === "voices"}
        <Notice>
          The helper has to be switched on first.
          <a href={preset === "maple" ? MAPLE_GUIDE : VOICES_GUIDE} target="_blank" rel="noreferrer">How to switch it on</a>
        </Notice>
      {/if}
    {/if}
    <TextField
      label="Name"
      hint="People see it when they decide whether it may read their story."
      maxlength={60}
      autocomplete="off"
      required
      bind:value={name}
    />
    <TextField
      label="Address"
      type="url"
      hint={preset === "nearby" && !service
        ? "For Ollama on the same machine: http://host.docker.internal:11434/v1. On another one, use its address, such as http://192.168.1.20:11434/v1. Either way, set the program to accept connections from other computers."
        : isMapleHelper(address)
          ? "Leave this as it is. At another address, people would be told that you run the models."
          : "The part before /chat/completions, /v1/messages or /models."}
      autocomplete="off"
      required
      bind:value={address}
    />
    <!-- Browsers ignore "off" on a password field and fill in a saved password. -->
    {#if !noKey}
      <TextField
        label="Key"
        type="password"
        hint={service?.has_key
          ? "One is stored. Leave this empty to keep it."
          : "Leave this empty if it needs none. It is stored encrypted and never shown again."}
        autocomplete="new-password"
        bind:value={key}
      />
    {/if}
    {#if service?.has_key}
      <Switch look="box" label="Remove the stored key" bind:checked={noKey} />
    {/if}
  </form>
  {#snippet actions()}
    <Button onclick={() => (open = false)}>Cancel</Button>
    <Button look="main" type="submit" form={id} busy={sending.busy}>
      {service ? "Save" : "Add"}
    </Button>
  {/snippet}
</Dialog>

<style>
  form {
    display: grid;
    gap: 18px;
  }
</style>
