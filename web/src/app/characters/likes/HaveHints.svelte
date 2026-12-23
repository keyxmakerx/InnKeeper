<script lang="ts">
  import { onDestroy } from "svelte";
  import { askForHints, readHints } from "../../../engine";
  import type { PlayerLimit } from "../../../protocol/PlayerLimit";
  import Button from "../../../ui/Button.svelte";
  import Dialog from "../../../ui/Dialog.svelte";
  import { NotAdjusted } from "../../../ui/readers";
  import Select from "../../../ui/Select.svelte";
  import type { Models } from "../../ai/mine.svelte";
  import { address } from "../../shell/address";
  import { askOnce } from "../story/assistant.svelte";

  type Props = {
    open: boolean;
    models: Models;
    wish: string;
    limits: readonly PlayerLimit[];
    onhints: (hints: string[]) => void;
  };
  let { open = $bindable(), models, wish, limits, onhints }: Props = $props();

  const choices = $derived(models.choices);
  const keyOf = (one: (typeof choices)[number]) => JSON.stringify(one.ref);
  let picked = $state<string>();
  // Never another one by itself: if it goes away, the user picks again.
  const choice = $derived(choices.find((one) => keyOf(one) === picked));
  const named = $derived(limits.some(({ text }) => text.trim()));

  $effect.pre(() => {
    if (!open || picked !== undefined) return;
    const usual = models.default && models.find(models.default);
    if (usual) picked = keyOf(usual);
  });

  let running = $state<AbortController>();
  let failed = $state("");
  onDestroy(() => running?.abort());

  function stop() {
    running?.abort();
    running = undefined;
  }

  // Only from the button that says who gets the wish, and each time anew.
  async function ask() {
    if (!choice || running) return;
    const mine = new AbortController();
    running = mine;
    failed = "";
    try {
      const reply = await askOnce(choice, askForHints(wish, limits), [choice.ref.service], mine.signal);
      if (running !== mine) return;
      const hints = readHints(reply);
      if (!hints) throw new NotAdjusted("The AI sent back nothing to use.");
      open = false;
      onhints(hints);
    } catch (error) {
      if (running !== mine) return;
      failed = (error instanceof NotAdjusted && error.message) || "That did not work.";
    } finally {
      if (running === mine) running = undefined;
    }
  }
</script>

<Dialog
  title="Who may read this wish, once?"
  bind:open
  onclose={() => {
    stop();
    failed = "";
  }}
>
  {#if choices.length}
    <Select
      label="AI model"
      disabled={!!running}
      options={[
        ...(choice ? [] : [{ value: "", label: "Choose one" }]),
        ...choices.map((one) => ({ value: keyOf(one), label: `${one.name}, ${one.service}` })),
      ]}
      bind:value={() => (choice ? keyOf(choice) : ""), (value) => (picked = value)}
    />
  {/if}
  {#if choice}
    <p>
      <b>{choice.service}</b> gets this wish one time{named ? ", together with your limits," : ""} to
      write the hints. It gets nothing else about you or your stories. While you play, no AI is told
      the wish.
    </p>
  {:else if !choices.length}
    <p>You have no AI yet that could write them. You can add one, or write the hints yourself.</p>
  {/if}
  <p role="status" class={{ unseen: !running && !failed }}>
    {#if running}Writing the hints…{:else if failed}{failed} Your wish is still there.{/if}
  </p>
  {#snippet actions()}
    <Button onclick={() => (open = false)}>{running ? "Stop" : "Not now"}</Button>
    {#if choice}
      <Button look="main" busy={!!running} onclick={ask}>
        {failed ? "Try again" : "Let it read the wish"}
      </Button>
    {:else if !choices.length}
      <Button look="main" href={address.services}>Add an AI service</Button>
    {/if}
  {/snippet}
</Dialog>

<style>
  p {
    margin-top: 16px;
  }
</style>
