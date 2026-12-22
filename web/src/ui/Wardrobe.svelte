<script lang="ts">
  import Button from "./Button.svelte";
  import { cleanWords, longestName, type Outfit, wears } from "./ledger";
  import Row from "./Row.svelte";
  import TextField from "./TextField.svelte";
  import { type Accent, voiceClass } from "./theme";
  import WornPieces from "./WornPieces.svelte";

  type Props = {
    accent?: Accent;
    outfits: readonly Outfit[];
    /** Changed, or a new one. */
    onchange: (outfit: Outfit) => void;
    onremove: (outfit: Outfit) => void;
  };

  let { accent = "gray", outfits, onchange, onremove }: Props = $props();
  let name = $state("");
  let added = $state<string>();
  const typed = $derived(cleanWords(name, longestName));
  const taken = $derived(outfits.some((one) => one.name.toLowerCase() === typed.toLowerCase()));

  function add(event: SubmitEvent) {
    event.preventDefault();
    if (!typed || taken) return;
    added = crypto.randomUUID();
    onchange({ id: added, name: typed, pieces: [] });
    name = "";
  }
</script>

<!-- On a character's page: everything they could wear, by name. -->
<div class={voiceClass(accent)}>
  {#each outfits as outfit (outfit.id)}
    <!-- By itself, so that what is being typed stays when only something else changes. -->
    {const saved = $derived(outfit.name)}
    <Row title={outfit.name} line={wears(outfit.pieces) || "Nothing in it yet"} open={outfit.id === added}>
      <div class="in">
        <ul><WornPieces pieces={outfit.pieces} onchange={(pieces) => onchange({ ...outfit, pieces })} /></ul>
        <TextField
          label="Name of this outfit"
          value={saved}
          maxlength={longestName}
          onchange={(event) => {
            const next = cleanWords(event.currentTarget.value, longestName);
            if (next) onchange({ ...outfit, name: next });
            else event.currentTarget.value = outfit.name;
          }}
        />
        <div><Button small icon="remove" onclick={() => onremove(outfit)}>Delete this outfit</Button></div>
      </div>
    </Row>
  {/each}
  <form onsubmit={add}>
    <TextField label="Add an outfit" bind:value={name} placeholder="such as Festival" maxlength={longestName} error={typed && taken ? "There is one of that name already." : undefined} />
    <Button type="submit" disabled={!typed || taken}>Add</Button>
  </form>
</div>

<style>
  .in {
    display: grid;
    gap: 14px;
  }
  ul {
    --margin: 14px; /* the lines have no names here */
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  form {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    max-width: 460px;
    margin-top: 16px;
  }
  form > :global(:first-child) {
    flex: 1;
  }
  form > :global(button) {
    margin-top: 28px;
  }
</style>
