<script lang="ts">
  import type { Preset } from "../../protocol/Preset";
  import type { Tuning } from "../../protocol/Tuning";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Select from "../../ui/Select.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import type { Kept } from "./kept.svelte";

  type Props = {
    kept: Kept;
    /** What is set now. */
    settings: Tuning;
    /** They cannot be saved as they are. */
    refused: boolean;
    onuse: (settings: Tuning) => void;
  };
  let { kept, settings, refused, onuse }: Props = $props();

  let naming = $state(false);
  let name = $state("");
  let busy = $state(false);
  let failed = $state(false);

  // Nobody has to say what is in use: it is the one that is the same.
  const sorted = (tuning: Tuning) =>
    JSON.stringify(Object.entries(tuning).filter(([, value]) => value !== null).sort());
  const now = $derived(kept.all.find((one) => sorted(one.settings) === sorted(settings)));
  const isEmpty = $derived(Object.keys(settings).length === 0);

  async function attempt(work: () => Promise<void>): Promise<boolean> {
    busy = true;
    failed = false;
    try {
      await work();
    } catch {
      failed = true;
    }
    busy = false;
    return !failed;
  }
  async function keep(event: Event) {
    event.preventDefault();
    if (!name.trim() || busy) return;
    if (!(await attempt(() => kept.keep(name, settings)))) return;
    toast(`Kept as “${name.trim()}”`);
    naming = false;
    name = "";
  }
  function use(id: string | undefined) {
    const one = kept.all.find((other) => other.id === id);
    if (!one || one === now) return;
    const before = settings;
    onuse(one.settings);
    toast(`Uses “${one.name}” now`, () => onuse(before));
  }
  async function remove({ id, name, settings }: Preset) {
    if (await attempt(() => kept.remove(id))) {
      toast(`“${name}” is deleted`, () => void attempt(() => kept.keep(name, settings)));
    }
  }
</script>

<div class="kept">
  {#if kept.all.length > 0}
    <Select
      label="Kept settings"
      hint="Picking some copies them here, in place of what is set."
      options={[
        ...(now ? [] : [{ value: "", label: "Pick some to use them", disabled: true }]),
        ...kept.all.map(({ id, name }) => ({ value: id, label: name })),
      ]}
      bind:value={() => now?.id ?? "", use}
    />
  {/if}
  {#if naming}
    <form onsubmit={keep}>
      <TextField
        label="Keep these settings as"
        hint={kept.named(name) ? "This takes the place of the ones you have under that name." : undefined}
        autofocus
        maxlength={100}
        bind:value={name}
      />
      <div class="do">
        <Button type="submit" look="main" small {busy} disabled={!name.trim() || refused}>Keep</Button>
        <Button small onclick={() => (naming = false)}>Cancel</Button>
      </div>
    </form>
  {:else}
    <div class="do">
      {#if !now && !isEmpty}
        <Button small onclick={() => (naming = true)}>Keep these settings</Button>
      {/if}
      {#if now}
        <Button small icon="remove" {busy} onclick={() => remove(now)}>Delete “{now.name}”</Button>
      {/if}
    </div>
  {/if}
  {#if failed}<Notice look="problem">That could not be saved. Try again.</Notice>{/if}
</div>

<style>
  .kept,
  form {
    display: grid;
    gap: 12px;
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .do:empty {
    display: none;
  }
</style>
