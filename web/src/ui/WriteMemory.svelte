<script lang="ts">
  import Button from "./Button.svelte";
  import Dialog from "./Dialog.svelte";
  import KnownBy from "./KnownBy.svelte";
  import { memoryKinds, type MemoryKindName } from "./memory";
  import Select from "./Select.svelte";
  import TextArea from "./TextArea.svelte";
  import TextField from "./TextField.svelte";
  import type { Accent } from "./theme";

  type Props = {
    open?: boolean;
    people: readonly { id: string; name: string; src?: string; accent?: Accent }[];
    onkeep: (memory: { kind: MemoryKindName; title: string; text: string; knows: string[] }) => void;
  };

  let { open = $bindable(false), people, onkeep }: Props = $props();
  let kind = $state<MemoryKindName>("person");
  let title = $state("");
  let text = $state("");
  let knows = $state<string[]>([]);
  const options = (Object.keys(memoryKinds) as MemoryKindName[]).map((value) => ({ value, label: memoryKinds[value].group }));

  function keep() {
    onkeep({ kind, title: title.trim(), text: text.trim(), knows });
    title = "";
    text = "";
    knows = [];
    open = false;
  }
</script>

<!-- What the person wants remembered, in their own words. Closing it by accident keeps the words. -->
<Dialog bind:open title="Write a memory">
  <div>
    <TextArea label="What should be remembered" placeholder="One thing, in a sentence or two" bind:value={text} />
    <TextField label="In a word or two" placeholder="Silver key" bind:value={title} />
    <Select label="It belongs under" bind:value={kind} {options} />
    <KnownBy {people} {knows} onchange={(now) => (knows = now)} />
    {#if !knows.length}<p>While nobody is chosen, no character is told about it.</p>{/if}
  </div>
  {#snippet actions()}
    <Button onclick={() => (open = false)}>Cancel</Button>
    <Button look="main" disabled={!text.trim()} onclick={keep}>Remember it</Button>
  {/snippet}
</Dialog>

<style>
  div {
    display: grid;
    gap: 18px;
  }
  p {
    margin-top: -8px;
    color: var(--mut);
    font-size: 14px;
  }
</style>
