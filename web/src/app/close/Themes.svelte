<script lang="ts">
  import type { CloseTheme } from "../../protocol/CloseTheme";
  import type { ThemeUse } from "../../protocol/ThemeUse";
  import Button from "../../ui/Button.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import Panel from "../../ui/Panel.svelte";
  import Segments from "../../ui/Segments.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { added, CLOSE_LIMITS } from "./close.svelte";

  type Props = {
    themes: readonly CloseTheme[];
    onchange: (change: (themes: readonly CloseTheme[]) => CloseTheme[]) => void;
  };
  let { themes, onchange }: Props = $props();

  const how: { value: ThemeUse; label: string }[] = [
    { value: "often", label: "Often" },
    { value: "sometimes", label: "Sometimes" },
    { value: "ask_first", label: "Ask me first" },
  ];
  const remove = (gone: string) => onchange((all) => all.filter(({ id }) => id !== gone));
  const use = (id: string, how: ThemeUse) => onchange((all) => all.map((one) => (one.id === id ? { ...one, how } : one)));
  let fresh = $state("");
  const isFull = $derived(themes.length >= CLOSE_LIMITS.themes);

  function add(event: SubmitEvent) {
    event.preventDefault();
    const text = fresh.trim();
    if (!text || isFull) return;
    // The careful one, until the user picks another.
    const theme: CloseTheme = { id: crypto.randomUUID(), text, how: "ask_first" };
    onchange((all) => added(all, theme, CLOSE_LIMITS.themes));
    fresh = "";
  }
</script>

<Panel title="Your themes" line="In your own words. InnKeeper never suggests any.">
  {#if themes.length}
    <ul>
      {#each themes as theme (theme.id)}
        <li>
          <strong>{theme.text}</strong>
          <IconButton icon="remove" label="Delete “{theme.text}”" onclick={() => remove(theme.id)} />
          <div class="how">
            <Segments
              label={theme.text}
              options={how}
              bind:value={() => theme.how, (how) => use(theme.id, how)}
            />
          </div>
        </li>
      {/each}
    </ul>
  {/if}
  <form onsubmit={add}>
    <TextField label="Another one" maxlength={CLOSE_LIMITS.theme} bind:value={fresh} />
    <Button icon="add" type="submit" disabled={isFull}>Add</Button>
  </form>
  <p>“Ask me first” waits under the soft dot until you say yes. Nothing interrupts the story.</p>
</Panel>

<style>
  ul { display: grid; gap: 16px; margin: 0 0 12px; padding: 0; list-style: none; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px 12px; }
  strong { font-weight: 600; overflow-wrap: anywhere; }
  .how { display: grid; grid-column: 1 / -1; justify-items: start; }
  form { display: flex; align-items: end; gap: 10px; }
  form > :global(:first-child) { flex: 1; min-width: 0; }
  p { margin: 12px 0 0; color: var(--mut); font-size: 14px; line-height: 1.4; }
</style>
