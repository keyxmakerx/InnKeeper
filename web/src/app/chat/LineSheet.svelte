<script lang="ts">
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import Button from "../../ui/Button.svelte";
  import type { Speaker as Shown } from "../../ui/cast";
  import Dialog from "../../ui/Dialog.svelte";
  import Icon from "../../ui/Icon.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import type { IconName } from "../../ui/icons";
  import MarkPicker from "../../ui/MarkPicker.svelte";
  import ModelTag from "../../ui/ModelTag.svelte";
  import Speech from "../../ui/Speech.svelte";
  import TextArea from "../../ui/TextArea.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { voiceClass } from "../../ui/theme";
  import { toast } from "../../ui/toasts.svelte";
  import { type Aloud, lineOf } from "../aloud/aloud.svelte";
  import { keptMemories, memoriesStay } from "./kept";
  import { markOf, reasonOf, reasons } from "./marks";
  import NotAgain from "./NotAgain.svelte";
  import { LONGEST_OWN } from "./nudges";
  import type { Playing } from "./playing.svelte";
  import { address } from "../shell/address";
  import { asSaid, type Tired } from "../tired/tired.svelte";
  import { isPerson } from "./story.svelte";

  type Props = {
    playing: Playing;
    aloud: Aloud;
    tired: Tired;
    line: SavedMessage;
    /** Who wrote it. Nobody for whom the user plays. */
    who: Shown | undefined;
    oncopy: (words: string) => void;
    onclose: () => void;
    onmodel: (id: string) => void;
    onrewrite: (line: SavedMessage, length?: "shorter" | "longer", wish?: string) => void;
    /** Shows another answer to the same moment. Counts from 1. */
    onflip: (to: number) => void;
    onedit: (line: SavedMessage, text: string) => void;
    onpicture: (line: SavedMessage) => void;
    ondelete: (line: SavedMessage) => void;
  };
  let { playing, aloud, tired, line, who, oncopy: copy, onclose, onmodel, onrewrite, onflip, onedit, onpicture, ondelete }: Props = $props();

  const { story } = $derived(playing);
  const versions = $derived(story.versions(line));
  const at = $derived(versions.findIndex(({ id }) => id === line.id) + 1);
  const isNewest = $derived(line.id === story.branch.at(-1)?.id);
  const isHeard = $derived(aloud.now === line.id);
  /** What is being changed in it. */
  let draft = $state<string>();
  const isChanged = $derived(draft !== undefined && draft !== line.text);
  /** Picking what nobody should open with again. All of it can be read meanwhile. */
  let picking = $state(false);
  const cut = $derived(playing.cuts.get(line.id) ?? []);
  /** Enough to know which one it is. */
  const LINE = 220;
  const words = $derived(line.text.length > LINE && !picking ? `${line.text.slice(0, LINE).trimEnd()}…` : line.text);

  let open = $state(true);
  let next: (() => void) | undefined;
  /** Most of what is here ends with the sheet. The line is gone from here once it is closed. */
  const then = (what: (line: SavedMessage) => void) => () => {
    const kept = line;
    next = () => what(kept);
    open = false;
  };
  const toList = then(() => (location.hash = address.tired));
  // The AI outside the story takes no nudges.
  const wish = $derived(line.out_of_character ? "" : (playing.wishes.get(line.after) ?? ""));
  const again = (length?: "shorter" | "longer") => {
    const said = wish;
    then((line) => onrewrite(line, length, said))();
  };
  function save() {
    const text = draft!;
    if (isChanged) then((line) => onedit(line, text))();
    else open = false;
  }
  function closed() {
    onclose();
    next?.();
  }
  async function hide({ id }: SavedMessage, hidden: boolean) {
    if (!(await story.hide(id, hidden))) return;
    const kept = hidden ? keptMemories(playing, id) : 0;
    const also = kept > 0 ? `. ${memoriesStay(kept)}` : "";
    toast(hidden ? `Hidden from every AI${also}` : "The AI can read it again", () => void story.hide(id, !hidden));
  }
  async function goBack(line: SavedMessage) {
    const before = story.branch.at(-1)?.id;
    if (!(await playing.goBack(line))) return;
    toast("You are back here. What came after is kept", () => {
      if (before) void story.goTo(before);
    });
  }
</script>

{#snippet row(icon: IconName, label: string, onclick: () => void, opens = false)}
  <button type="button" class="do" aria-haspopup={opens ? "dialog" : undefined} {onclick}><Icon name={icon} size={21} /><span>{label}</span></button>
{/snippet}

<Dialog
  title={who ? `${who.name}’s line` : "Your line"}
  dismissable={!isChanged}
  bind:open
  onclose={closed}
>
  {#if draft !== undefined}
    <TextArea label="Edit this message" rows={7} bind:value={draft} />
    <div class="chips">
      <Button look="main" onclick={save}>Save</Button>
      <Button onclick={() => (draft = undefined)}>Cancel</Button>
    </div>
  {:else}
    <!-- Or a phone would open its keyboard for the text field below. -->
    <!-- svelte-ignore a11y_autofocus -->
    <div class={["words", who && !who.narrator && voiceClass(who.accent ?? "gray")]} tabindex="-1" autofocus><Speech text={words} oncopy={copy} /></div>
    {#if cut.length && !line.hidden}
      <p class="cut">
        <Icon name="rubber" size={18} />
        <span><b>Cut:</b> {cut.map((one) => `“${asSaid(one)}”`).join(", ")} <button type="button" class="link" onclick={toList}>Your list</button></span>
      </p>
    {/if}
    {#if who?.model}<div><ModelTag model={who.model} who={who.name} onclick={then(() => onmodel(who.id))} /></div>{/if}
    {#if versions.length > 1}
      <div class="versions">
        <IconButton icon="back" label="Earlier version" disabled={at <= 1} onclick={() => onflip(at - 1)} />
        <span aria-live="polite">{at} of {versions.length}</span>
        <IconButton icon="next" label="Later version" disabled={at >= versions.length} onclick={() => onflip(at + 1)} />
      </div>
    {/if}
    {#if !line.hidden && !isPerson(line.from)}
      <form
        aria-label="Write it again"
        onsubmit={(event) => {
          event.preventDefault();
          again();
        }}
      >
        {#if !line.out_of_character}
          <TextField
            label="What should be different? (optional)"
            maxlength={LONGEST_OWN}
            enterkeyhint="go"
            bind:value={() => wish, (text) => playing.wishes.set(line.after, text)}
          />
        {/if}
        <div class="chips">
          <Button look="main" type="submit">Write again</Button>
          <Button onclick={() => again("shorter")}>Shorter</Button>
          <Button onclick={() => again("longer")}>Longer</Button>
        </div>
      </form>
    {/if}
    <div class="all">
      {#if !line.hidden && !line.out_of_character && !isPerson(line.from)}
        <NotAgain {tired} text={line.text} isOnePerson={typeof line.from === "object"} bind:picking onlist={toList} />
      {/if}
      {@render row("edit", "Change the words", () => (draft = line.text))}
      {#if line.hidden}
        {@render row("show", "Let the AI read it again", then((line) => void hide(line, false)))}
      {:else}
        {@render row(isHeard ? "stop" : "sound", isHeard ? "Stop reading aloud" : "Read aloud", then((line) => aloud.toggle(lineOf(line))))}
        {@render row("picture", line.picture ? "See the picture" : "Picture of this moment", then(onpicture), true)}
        {#if !isNewest}{@render row("branch", "Go back to here", then((line) => void goBack(line)))}{/if}
        {#if !line.out_of_character}
          <div class="mark">
            <MarkPicker reason={reasonOf(line.mark)} {reasons} onchange={(reason) => story.mark(line.id, markOf(reason))} />
            <span aria-hidden="true">Worth remembering</span>
          </div>
        {/if}
        {@render row("hide", "Hide from the AI", then((line) => void hide(line, true)))}
      {/if}
      {@render row("remove", "Delete", then(ondelete), true)}
    </div>
  {/if}
</Dialog>

<style>
  .words {
    font: var(--weight) var(--told-size) / 1.4 var(--told);
    overflow-wrap: anywhere;
    outline: none;
  }
  form {
    display: grid;
    gap: 10px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 9px;
  }
  .versions {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-left: -8px;
    color: var(--mut);
    font-variant-numeric: tabular-nums;
  }
  .do,
  .mark {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-items: center;
    width: 100%;
    min-height: 48px;
    text-align: left;
  }
  .do {
    border-radius: var(--r);
  }
  .do:hover {
    background: var(--soft);
  }
  .do > :global(svg) {
    color: var(--acc);
  }
  /* Its icon stands in the line of the others: 21 px wide, in the middle of a round button. */
  .mark {
    gap: 0 4.5px;
    margin-left: -7.5px;
  }
  .mark > :global(button) {
    color: var(--acc);
  }
  /* Its words can be pressed too, as with the others. */
  .mark > :global(button)::after {
    content: "";
    position: absolute;
    inset: 0 -160px 0 0;
  }
  @media (max-width: 640px) {
    .mark {
      column-gap: 0.5px;
      margin-left: -11.5px;
    }
  }
  .cut {
    display: flex;
    gap: 9px;
    align-items: start;
    color: var(--mut);
    font-size: 14.5px;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }
  .cut > :global(svg) {
    flex: none;
    margin-top: 1px;
    color: var(--acc);
  }
  .cut b {
    color: var(--ink);
  }
  .link {
    position: relative;
    margin-left: 8px;
    color: var(--acc);
    font: 600 14.5px var(--ui);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .link::after {
    content: "";
    position: absolute;
    inset: -12px -6px;
  }
</style>
