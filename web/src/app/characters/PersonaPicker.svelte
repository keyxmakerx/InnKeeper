<script lang="ts">
  import type { Piece } from "../../protocol/Piece";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import OptionCards from "../../ui/OptionCards.svelte";
  import TextArea from "../../ui/TextArea.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { newPersona, personaLine } from "./personas";

  type Props = {
    personas: readonly Piece[];
    /** The id of the one to play as. */
    value: string | undefined;
    onchange?: (id: string) => void;
    /** Saves a new one. It is picked once this is done, and stays in the form
        if it fails. */
    onadd: (persona: Piece) => Promise<void>;
    /** The form is open. */
    adding?: boolean;
  };

  let { personas, value = $bindable(), onchange, onadd, adding = $bindable(false) }: Props = $props();

  const LONGEST_NAME = 200;

  let name = $state("");
  let description = $state("");
  let saving = $state(false);
  let missing = $state(false);
  let failed = $state(false);
  const id = $props.id();

  const options = $derived(
    personas.map((persona) => ({
      value: persona.id,
      label: persona.name,
      about: personaLine(persona),
    })),
  );

  function pick(chosen: string) {
    value = chosen;
    onchange?.(chosen);
  }

  async function add(event: SubmitEvent) {
    event.preventDefault();
    if (saving) return;
    missing = !name.trim();
    if (missing) return;
    saving = true;
    failed = false;
    const persona = newPersona(name, description);
    try {
      await onadd(persona);
      pick(persona.id);
      adding = false;
      [name, description] = ["", ""];
    } catch {
      failed = true;
    } finally {
      saving = false;
    }
  }
</script>

<!-- Whom the user plays, where a story starts. -->
<div class="picker">
  {#if personas.length > 0}
    <OptionCards label="Play as" {options} value={value ?? ""} onchange={pick} />
  {:else}
    <p>Who are you in this story? A name is enough to start.</p>
  {/if}
  <div><Button icon="add" onclick={() => (adding = true)}>Add a persona</Button></div>
</div>

<Dialog title="Add a persona" bind:open={adding}>
  <form {id} onsubmit={add} novalidate>
    <TextField
      label="Name"
      autocomplete="off"
      maxlength={LONGEST_NAME}
      error={missing && !name.trim() ? "Give them a name." : undefined}
      bind:value={name}
    />
    <TextArea
      label="Description"
      rows={5}
      hint="Who they are and what others notice. The AI of every character in the story reads this."
      bind:value={description}
    />
    {#if failed}
      <p class="failed" role="alert">That could not be saved. What you wrote is still here.</p>
    {/if}
  </form>
  {#snippet actions()}
    <Button onclick={() => (adding = false)}>Cancel</Button>
    <Button look="main" type="submit" form={id} busy={saving}>Add</Button>
  {/snippet}
</Dialog>

<style>
  .picker,
  form {
    display: grid;
    gap: 14px;
  }
  .picker > p {
    margin: 0;
  }
  .failed {
    margin: 0;
    color: var(--bad);
  }
</style>
