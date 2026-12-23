<script lang="ts">
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import IconButton from "../../ui/IconButton.svelte";
  import MarkPicker from "../../ui/MarkPicker.svelte";
  import Rewrite from "../../ui/Rewrite.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import { type Aloud, lineOf } from "../aloud/aloud.svelte";
  import ReadAloud from "../aloud/ReadAloud.svelte";
  import { keptMemories, memoriesStay } from "./kept";
  import { markOf, reasons, reasonOf } from "./marks";
  import type { Playing } from "./playing.svelte";
  import { isPerson } from "./story.svelte";

  type Props = {
    playing: Playing;
    aloud: Aloud;
    message: SavedMessage;
    /** The newest message has nothing to go back from. */
    newest: boolean;
    onpicture: () => void;
    ondelete: () => void;
  };
  let { playing, aloud, message, newest, onpicture, ondelete }: Props = $props();
  const { story } = $derived(playing);

  async function hide(hidden: boolean) {
    const { id } = message;
    if (!(await story.hide(id, hidden))) return;
    const kept = hidden ? keptMemories(playing, id) : 0;
    const also = kept > 0 ? `. ${memoriesStay(kept)}` : "";
    toast(hidden ? `Hidden from every AI${also}` : "The AI can read it again", () =>
      void story.hide(id, !hidden),
    );
  }
  async function goBack() {
    const before = story.branch.at(-1)?.id;
    if (!(await playing.goBack(message))) return;
    toast("You are back here. What came after is kept", () => {
      if (before) void story.goTo(before);
    });
  }
</script>

{#if message.hidden}
  <IconButton icon="show" label="Let the AI read it again" onclick={() => hide(false)} />
{:else}
  {#if !isPerson(message.from)}
    <Rewrite
      onwrite={(length) => playing.rewrite(message, length === "same" ? undefined : length)}
    />
  {/if}
  <ReadAloud {aloud} line={lineOf(message)} />
  {#if !newest}<IconButton icon="branch" label="Go back to here" onclick={goBack} />{/if}
  {#if !message.out_of_character}
    <MarkPicker
      reason={reasonOf(message.mark)}
      {reasons}
      onchange={(reason) => story.mark(message.id, markOf(reason))}
    />
  {/if}
  <IconButton
    icon="picture"
    label={message.picture ? "See the picture" : "Picture of this moment"}
    aria-haspopup="dialog"
    onclick={onpicture}
  />
  <IconButton icon="hide" label="Hide from the AI" onclick={() => hide(true)} />
{/if}
<IconButton icon="remove" label="Delete" aria-haspopup="dialog" onclick={ondelete} />
