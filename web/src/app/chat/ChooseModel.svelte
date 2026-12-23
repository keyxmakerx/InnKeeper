<script lang="ts">
  import type { Audience } from "../../protocol/Audience";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import ModelPicker from "../../ui/ModelPicker.svelte";
  import Switch from "../../ui/Switch.svelte";
  import { address } from "../shell/address";
  import { type Choice, permits } from "../ai/mine.svelte";
  import { modelKey } from "./models";
  import type { Playing } from "./playing.svelte";

  type Props = {
    playing: Playing;
    models: readonly Choice[];
    /** Whose model is chosen. The dialog is open while this is set. */
    voice: Audience | "everyone" | undefined;
    /** The model they have at the moment. */
    now: Choice | undefined;
    onclose: () => void;
  };
  let { playing, models, voice, now, onclose }: Props = $props();

  let value = $state<string>();
  let all = $state(false);
  let busy = $state(false);
  const alone = $derived(voice !== undefined && voice !== "everyone");
  const choices = $derived(
    models.map((one) => ({
      id: modelKey(one.ref),
      name: one.name,
      about: `Through ${one.service}${permits(one)}.`,
    })),
  );
  const key = (model: Choice | undefined) => model && modelKey(model.ref);
  const chosen = $derived.by(() => {
    const picked = models.find((model) => key(model) === value);
    if (picked || !voice) return picked;
    // Whoever is here because of a problem with one model wants another.
    const problem = playing.writing?.slow || playing.failure || playing.asking;
    const other = models.find((model) => key(model) !== key(now));
    return (problem ? other : now) ?? now ?? models[0];
  });

  async function use() {
    if (!chosen || !voice) return;
    busy = true;
    await playing.useModel(all ? "everyone" : voice, chosen.ref);
    busy = false;
    close();
  }
  function close() {
    value = undefined;
    all = false;
    onclose();
  }
</script>

<Dialog
  title={alone ? `Who writes for ${playing.story.nameOf(voice as Audience)}?` : "Which AI writes this story?"}
  bind:open={() => voice !== undefined, (open) => open || close()}
>
  {#if chosen}
    <div class="form">
      <ModelPicker models={choices} bind:value={() => modelKey(chosen.ref), (to) => (value = to)} />
      {#if alone}
        <Switch
          look="box"
          label="Use it for the whole story"
          hint="For everyone who has no model of their own."
          bind:checked={all}
        />
      {/if}
    </div>
  {:else}
    <p>Characters speak through an AI service, and there is none yet. Add one to begin.</p>
  {/if}
  {#snippet actions()}
    <Button onclick={close}>Cancel</Button>
    {#if chosen}<Button look="main" {busy} onclick={use}>Use this model</Button>
    {:else}<Button look="main" href={address.services}>AI services</Button>{/if}
  {/snippet}
</Dialog>

<style>
  .form {
    display: grid;
    gap: 16px;
  }
</style>
