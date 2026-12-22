<script lang="ts">
  import Button from "../../../ui/Button.svelte";
  import Dialog from "../../../ui/Dialog.svelte";
  import Select from "../../../ui/Select.svelte";
  import type { Assistant } from "./assistant.svelte";
  import type { Editing } from "../editing.svelte";

  let { assistant, page }: { assistant: Assistant; page: Editing } = $props();

  const choices = $derived(assistant.models.choices);
  const keyOf = (one: (typeof choices)[number]) => JSON.stringify(one.ref);
  let picked = $state<string>();
  const choice = $derived(choices.find((one) => keyOf(one) === picked) ?? assistant.choice);
  const known = $derived(choice && page.allows(choice.ref.service));
</script>

<Dialog
  bind:open={() => assistant.asking, (open) => open || assistant.close()}
  title="Which AI may help?"
  onclose={() => (picked = undefined)}
>
  {#if choice}
    <Select
      label="AI model"
      options={choices.map((one) => ({ value: keyOf(one), label: `${one.name}, ${one.service}` }))}
      bind:value={() => keyOf(choice), (value) => (picked = value)}
    />
    <p>
      <b>{choice.service}</b>
      {known ? "may already read" : "will be able to read"}
      {page.story ? "this story and its chat." : "what you ask about here, until you leave this page."}
      {#if assistant.gets === "picture"}
        For a description it gets only what everyone may read about this. Your notes for no AI are
        never sent.
      {:else}
        Each time you ask, it gets the section and your wish, with the name, the line under it and
        the other sections that the same readers may know. Your notes for no AI are never sent.
      {/if}
    </p>
  {/if}
  {#snippet actions()}
    <Button onclick={() => assistant.close()}>Not now</Button>
    <Button look="main" disabled={!choice} onclick={() => choice && assistant.use(choice)}>
      {known ? "Use this one" : "Let it read"}
    </Button>
  {/snippet}
</Dialog>

<style>
  p {
    margin-top: 16px;
  }
</style>
