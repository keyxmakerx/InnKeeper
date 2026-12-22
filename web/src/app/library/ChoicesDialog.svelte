<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
  import WordsField from "../../ui/WordsField.svelte";
  import { type Choices, common } from "./catalogue";
  import Labels from "./Labels.svelte";
  import type { Library } from "./library.svelte";
  import { tidy } from "./publish";
  import { levelsAbout } from "./words";

  let { library, onclose }: { library: Library; onclose: () => void } = $props();

  let open = $state(true);
  let failed = $state(false);
  const choices = $derived(library.notes.choices);

  async function change(part: Partial<Choices>) {
    failed = false;
    try {
      await library.choose({ ...choices, ...part });
    } catch {
      failed = true;
    }
  }
  /** Only from what is shown, so that a hidden theme is not brought up here. */
  const suggested = $derived(common(library.shown.map(({ themes }) => themes)).slice(0, 12));
</script>

<Dialog bind:open title="What you see" {onclose}>
  <div class="all">
    <Switch
      label="Show NSFW"
      hint={levelsAbout.nsfw}
      bind:checked={() => choices.nsfw, (nsfw) => void change({ nsfw })}
    />
    <Switch
      label="Show Edge"
      hint="What most readers of NSFW would not want to come across. Each names its themes."
      bind:checked={() => choices.edge, (edge) => void change({ edge })}
    />
    <WordsField
      label="Themes to hide"
      hint="Hides everything with one of these as a theme or a tag, whatever its level."
      placeholder="Add a theme"
      words={choices.hidden}
      onchange={(words) => void change({ hidden: tidy(words) })}
    />
    <Labels
      label="Used by what you see now. Tap one to hide it:"
      words={suggested}
      onpick={(word) => void change({ hidden: tidy([...choices.hidden, word]) })}
    />
    <p class="quiet">
      Your choices are saved so only you can open them, and your browser does the hiding. When you
      open something, copy it or see its picture, the server can tell.
    </p>
    {#if failed}<Notice look="problem">That could not be saved. Try again.</Notice>{/if}
  </div>
  {#snippet actions()}<Button look="main" onclick={() => (open = false)}>Done</Button>{/snippet}
</Dialog>

<style>
  .all {
    display: grid;
    gap: 18px;
  }
  .quiet {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
  }
</style>
