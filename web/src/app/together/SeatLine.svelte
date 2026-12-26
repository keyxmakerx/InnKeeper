<script lang="ts">
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import Button from "../../ui/Button.svelte";
  import type { Speaker } from "../../ui/cast";
  import Dialog from "../../ui/Dialog.svelte";
  import Icon from "../../ui/Icon.svelte";
  import type { IconName } from "../../ui/icons";
  import Speech from "../../ui/Speech.svelte";
  import TextArea from "../../ui/TextArea.svelte";
  import { voiceClass } from "../../ui/theme";
  import { type Aloud, lineOf } from "../aloud/aloud.svelte";

  type Props = {
    aloud: Aloud;
    line: SavedMessage;
    /** Who wrote it. Nobody for whom this person plays. */
    who: Speaker | undefined;
    oncopy: (words: string) => void;
    onclose: () => void;
    /** Only for what this person wrote, while they may. */
    onedit?: (line: SavedMessage, text: string) => void;
    ondelete?: (line: SavedMessage) => void;
  };
  let { aloud, line, who, oncopy, onclose, onedit, ondelete }: Props = $props();

  let draft = $state<string>();
  const isChanged = $derived(draft !== undefined && draft !== line.text);
  const isHeard = $derived(aloud.now === line.id);
  /** Enough to know which one it is. */
  const LINE = 220;
  const words = $derived(line.text.length > LINE ? `${line.text.slice(0, LINE).trimEnd()}…` : line.text);

  let open = $state(true);
  let next: (() => void) | undefined;
  /** What is here ends with the sheet. The line is gone from here once it is closed. */
  const then = (what: (line: SavedMessage) => void) => () => {
    const kept = line;
    next = () => what(kept);
    open = false;
  };
  function save() {
    // Both are gone from here once the sheet is closed.
    const [text, change] = [draft!, onedit];
    if (isChanged) then((line) => change?.(line, text))();
    else open = false;
  }
  function closed() {
    onclose();
    next?.();
  }
</script>

{#snippet row(icon: IconName, label: string, onclick: () => void, opens = false)}
  <button type="button" aria-haspopup={opens ? "dialog" : undefined} {onclick}><Icon name={icon} size={21} /><span>{label}</span></button>
{/snippet}

<!-- What somebody who plays along can do with a line. The host has more, in `LineSheet`. -->
<Dialog title={who ? `${who.name}’s line` : "Your line"} dismissable={!isChanged} bind:open onclose={closed}>
  {#if draft !== undefined}
    <TextArea label="Edit this message" rows={7} bind:value={draft} />
    <div class="chips">
      <Button look="main" disabled={!onedit} onclick={save}>Save</Button>
      <Button onclick={() => (draft = undefined)}>Cancel</Button>
    </div>
  {:else}
    <div class={["words", who && !who.narrator && voiceClass(who.accent ?? "gray")]}><Speech text={words} {oncopy} /></div>
    <div>
      {#if onedit}{@render row("edit", "Change the words", () => (draft = line.text))}{/if}
      {@render row(isHeard ? "stop" : "sound", isHeard ? "Stop reading aloud" : "Read aloud", then((line) => aloud.toggle(lineOf(line))))}
      {#if ondelete}{@render row("remove", "Delete", then(ondelete), true)}{/if}
    </div>
  {/if}
</Dialog>

<style>
  .words {
    font: var(--weight) var(--told-size) / 1.4 var(--told);
    overflow-wrap: anywhere;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 9px;
  }
  button {
    display: flex;
    gap: 12px;
    align-items: center;
    width: 100%;
    min-height: 48px;
    border-radius: var(--r);
    text-align: left;
  }
  button:hover {
    background: var(--soft);
  }
  button > :global(svg) {
    color: var(--acc);
  }
</style>
