<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import SearchField from "../../ui/SearchField.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import type { ModelInfo } from "./own";

  type Props = {
    /** What the service has. Empty if it did not say. */
    found: readonly ModelInfo[];
    picked: readonly ModelInfo[];
    onchange: (picked: ModelInfo[]) => void;
  };

  let { found, picked, onchange }: Props = $props();

  /** More than anyone reads through. Searching gets to the rest. */
  const MOST = 40;
  let wanted = $state("");
  let typed = $state("");

  const fits = $derived.by(() => {
    const words = wanted.toLowerCase().split(/\s+/).filter(Boolean);
    return found.filter(({ id, name }) => {
      const text = `${name} ${id}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  });

  const has = (id: string) => picked.some((model) => model.id === id);

  function toggle(model: ModelInfo) {
    onchange(has(model.id) ? picked.filter(({ id }) => id !== model.id) : [...picked, model]);
  }

  function add(event: SubmitEvent) {
    event.preventDefault();
    const id = typed.trim();
    if (id && !has(id)) {
      onchange([...picked, found.find((m) => m.id === id) ?? { id, name: id, context_tokens: null }]);
    }
    typed = "";
  }

  const about = ({ id, name, purpose, context_tokens }: ModelInfo) =>
    [
      id !== name && id,
      purpose === "decisions" && "only directs scenes",
      purpose === "pictures" && "makes pictures",
      purpose === "speech" && "reads aloud",
      context_tokens && `reads ${context_tokens.toLocaleString()} tokens`,
    ]
      .filter(Boolean)
      .join(", ");
</script>

{#if found.length > 0}
  <div class="finder">
    <SearchField label="Search {found.length.toLocaleString()} models" bind:value={wanted} />
    <ul aria-label="Models of this service">
      {#each fits.slice(0, MOST) as model (model.id)}
        <li>
          <Switch
            look="box"
            label={model.name}
            hint={about(model) || undefined}
            checked={has(model.id)}
            onchange={() => toggle(model)}
          />
        </li>
      {/each}
    </ul>
    <p role="status">
      {#if fits.length === 0}
        No model has that name.
      {:else if fits.length > MOST}
        {(fits.length - MOST).toLocaleString()} more. Search to find them.
      {/if}
    </p>
  </div>
{:else}
  <form onsubmit={add}>
    <TextField
      label="Name of the model"
      hint="This service gave no list. Copy the name from its own pages."
      bind:value={typed}
      autocomplete="off"
      spellcheck={false}
    />
    <Button type="submit" icon="add">Add</Button>
  </form>
{/if}

<style>
  .finder,
  form {
    display: grid;
    justify-items: start;
    gap: 12px;
    max-width: 560px;
  }
  .finder > :global(label) {
    width: 100%;
  }
  form > :global(.field) {
    width: 100%;
  }
  ul {
    display: grid;
    gap: 2px;
    width: 100%;
    max-height: 340px;
    padding: 6px;
    overflow: auto;
  }
  li {
    overflow-wrap: anywhere;
  }
  p {
    color: var(--mut);
  }
</style>
