<script lang="ts">
  import { onDestroy } from "svelte";
  import type { ProviderKind } from "../../protocol/ProviderKind";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { type MyService, ownTarget } from "./mine.svelte";
  import { askBeforeLeaving } from "../shell/unsent.svelte";
  import { askUsage, listOwnModels, type ModelInfo } from "./own";
  import { AiError, explain, LOCAL_HELP, MAPLE_HELP } from "./problem";
  import ProblemNote from "./ProblemNote.svelte";
  import {
    GOOGLE_READS,
    isLocal,
    isOurs,
    KEEPS_NOTHING,
    listens,
    MAPLE_SAYS,
    originOf,
    PRESETS,
    purposesAt,
    SAYS,
    tidyAddress,
  } from "./service";

  type Props = {
    /** The service to change. Leave out to add one. */
    service?: MyService;
    /** How "Use it for my stories" begins, for a new service. */
    forStories?: boolean;
    /** `found` are the models it has, if it said so. */
    onsave: (service: MyService, found: ModelInfo[], forStories: boolean) => void;
    oncancel: () => void;
  };

  let { service, forStories = false, onsave, oncancel }: Props = $props();

  const OTHER = "other";
  const presets = [
    ...PRESETS.map(({ name, local, through }) => ({
      value: name,
      label: through
        ? `${name}, through its program on this computer`
        : local
          ? `${name}, on this computer`
          : name,
    })),
    { value: OTHER, label: "Another address" },
  ];
  const kinds: { value: ProviderKind; label: string }[] = [
    { value: "openai_compatible", label: "OpenAI. Most programs and services do" },
    { value: "anthropic", label: "Anthropic" },
    { value: "gemini", label: "Google Gemini" },
    { value: "automatic1111", label: "AUTOMATIC1111, for pictures" },
    { value: "comfyui", label: "ComfyUI, for pictures" },
  ];

  // The form starts from the service and then keeps its own copy.
  // svelte-ignore state_referenced_locally
  const before = service;
  let from = $state(before ? OTHER : PRESETS[0]!.name);
  const preset = $derived(PRESETS.find(({ name }) => name === from));
  let name = $state(before?.name ?? "");
  let kind = $state<ProviderKind>(before?.kind ?? "openai_compatible");
  let address = $state(before?.base_url ?? "");
  let key = $state("");
  let noRetention = $state(before?.no_retention ?? true);
  // svelte-ignore state_referenced_locally
  let wanted = $state(forStories);

  let busy = $state(false);
  let failure = $state.raw<AiError>();
  let missing = $state<{ address?: string; key?: string }>({});
  const stop = new AbortController();
  onDestroy(() => stop.abort());

  // Picking from the list fills in an address, and that is not typing.
  askBeforeLeaving(
    () =>
      name !== (before?.name ?? "") ||
      key !== "" ||
      ![before?.base_url ?? "", preset?.base_url ?? ""].includes(address),
  );

  const typed = $derived(preset && !preset.local ? preset.base_url : address);
  const speaks = $derived(preset?.kind ?? kind);
  const url = $derived(tidyAddress(typed) ?? "");
  const origin = $derived(originOf(url));
  const local = $derived(isLocal(url));
  const writes = $derived(purposesAt(speaks, url).includes("chat"));
  /** Maple's program hands the text on, so what is true for others here is not for it. */
  const through = $derived(before ? before.through : preset?.through);
  /** A key belongs to the address it was entered for. */
  const keeps = $derived(!!before?.key && originOf(before.base_url) === origin);

  /** Whoever answers there may be someone else, so it counts as another service. */
  const moved = $derived(!!before && (before.base_url !== url || before.kind !== kind));

  function pick() {
    address = preset?.base_url ?? "";
    // Turning it off was meant for the one before.
    noRetention = true;
    failure = undefined;
    missing = {};
  }

  function filled(): MyService | undefined {
    missing = {};
    if (origin === null) {
      missing.address = "This is not a complete address. It should start with https:// or http://.";
    }
    if (isOurs(url)) missing.address = explain("own_server");
    if (!listens(speaks, url)) missing.address = explain("wrong_language");
    if (!key.trim() && before?.key && !keeps) {
      missing.key = "The address is a different one now, so enter its key again.";
    } else if (!key.trim() && (through || (preset && !preset.local)) && !keeps) {
      missing.key = "Enter the key from your account there.";
    }
    if (through && origin !== null && !local) missing.address = explain("helper_elsewhere");
    if (missing.address || missing.key) return;
    return {
      id: before && !moved ? before.id : crypto.randomUUID(),
      name: name.trim() || preset?.name || URL.parse(url)?.host || url,
      kind: speaks,
      base_url: url,
      // A browser cannot send one to a socket.
      key: speaks === "comfyui" ? null : key.trim() || (keeps ? before!.key : null),
      no_retention: noRetention,
      models: before?.models ?? [],
      ...(through ? { through } : {}),
    };
  }

  async function connect(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    failure = undefined;
    const next = filled();
    if (!next) return;
    busy = true;
    try {
      const found = await listOwnModels(ownTarget(next, ""), stop.signal);
      await checkKey(next);
      onsave(next, found, writes && wanted);
    } catch (thrown) {
      if (stop.signal.aborted) return;
      failure = thrown instanceof AiError ? thrown : new AiError("service_failed");
    } finally {
      busy = false;
    }
  }

  /** Some lists of models are public. This question needs the key, where it exists. */
  async function checkKey(next: MyService) {
    try {
      await askUsage(ownTarget(next, ""), stop.signal);
    } catch (thrown) {
      if (stop.signal.aborted) throw thrown;
      const refused = ["bad_credentials", "not_allowed"];
      if (thrown instanceof AiError && refused.includes(thrown.problem)) throw thrown;
    }
  }

  function saveAnyway() {
    const next = filled();
    if (next) onsave(next, [], writes && wanted);
  }
</script>

<form onsubmit={connect} novalidate>
  {#if before}
    <TextField label="Name" bind:value={name} autocomplete="off" />
  {:else}
    <Select label="Service" options={presets} bind:value={from} onchange={pick} />
  {/if}
  {#if !preset && !through}
    <Select label="Speaks the language of" options={kinds} bind:value={kind} />
  {/if}
  {#if !preset || preset.local}
    <TextField
      label="Address"
      type="url"
      bind:value={address}
      error={missing.address}
      hint="The part before /models or /chat/completions."
      autocomplete="off"
      spellcheck={false}
    />
  {/if}
  {#if speaks !== "comfyui"}
    <TextField
      label="Key"
      type="key"
      bind:value={key}
      error={missing.key}
      hint={keeps
        ? "One is saved. Type another to replace it."
        : local && !through
          ? "Leave this empty unless you set one in the program."
          : "From your account there. Saved so only you can open it."}
    />
  {/if}
  {#if local && URL.parse(url)?.port === "11434" && !through}
    <Notice>
      On a Mac, Ollama can keep your chats on its disk for a day. To stop that, set
      OLLAMA_KV_CACHE_DISK_SIZE to 0 and restart Ollama.
    </Notice>
  {/if}
  {#if speaks === "gemini"}
    <Notice>{GOOGLE_READS}</Notice>
  {:else if speaks === "automatic1111"}
    <Notice>{LOCAL_HELP.AUTOMATIC1111!(location.origin)}</Notice>
  {:else if speaks === "comfyui"}
    <Notice>
      {LOCAL_HELP.ComfyUI!(location.origin)} ComfyUI has no password, so let only this computer reach
      it.
    </Notice>
  {/if}
  {#if through}
    <Notice>
      <p>{MAPLE_SAYS}</p>
      <p class="next">
        You need <a href="https://maple.ai/docs/proxy" target="_blank" rel="noreferrer">Maple's
        program</a>
        on this computer, so this does not work on a phone. {MAPLE_HELP} Enter your key here and leave
        it out of the program.
      </p>
      <p class="next">
        For adult stories, pick its DeepSeek and not its Inkling, whose maker forbids explicit
        content.
      </p>
    </Notice>
  {/if}
  {#if origin && SAYS[origin]}<Notice>{SAYS[origin]}</Notice>{/if}
  {#if origin && KEEPS_NOTHING[origin]}
    <Switch
      look="box"
      label="Only use companies that do not keep the text"
      hint={KEEPS_NOTHING[origin]}
      bind:checked={noRetention}
    />
  {/if}
  {#if !before && writes}
    <Switch
      look="box"
      label="Use it for my stories"
      hint="Its first model that writes becomes your usual one. Stories with a model of their own keep it, and each story asks before a new service reads it. Keeper uses it as well, unless you picked another for it."
      bind:checked={wanted}
    />
  {/if}
  {#if moved}
    <Notice>
      With another address this counts as another service. Stories that use it ask you to pick a
      model again.
    </Notice>
  {/if}
  {#if failure}<ProblemNote problem={failure} {local} {through} />{/if}
  <div class="actions">
    <Button look="main" type="submit" {busy}>{busy ? "Connecting…" : "Connect"}</Button>
    {#if failure}<Button onclick={saveAnyway}>Save anyway</Button>{/if}
    <Button onclick={oncancel}>Cancel</Button>
  </div>
</form>

<style>
  form {
    display: grid;
    gap: 18px;
    max-width: 480px;
  }
  .next {
    margin-top: 10px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
</style>
