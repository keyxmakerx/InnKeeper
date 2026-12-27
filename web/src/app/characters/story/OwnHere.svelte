<script lang="ts">
  import Button from "../../../ui/Button.svelte";
  import Dialog from "../../../ui/Dialog.svelte";
  import Fold from "../../../ui/Fold.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import UndoButton from "../../../ui/UndoButton.svelte";
  import WrittenDown from "../../../ui/WrittenDown.svelte";
  import type { Names } from "../../shell/clash/words";
  import { differs } from "./differs";
  import type { StoryPage } from "./page.svelte";
  import { writtenOf } from "./scribe";
  import TwoTexts from "./TwoTexts.svelte";

  type Props = { page: StoryPage; id: string; names: Names };
  let { page, id, names }: Props = $props();

  const piece = $derived(page.piece(id));
  const original = $derived(page.original(id));
  const written = $derived(writtenOf(page, id, names));

  let sheet = $state<"take" | "back" | "keep">();
  const forStory = $derived(!page.isLore(id) && page.isForStory(id));
  let busy = $state(false);
  let problem = $state(false);
  const all = $derived(sheet && piece && original ? differs(original, piece, names) : []);

  /** Other stories follow the original too, so then the person sees what changes for them. */
  const asks = $derived(page.isOwn(id) && !!original && (page.usesOf(id) > 1 || page.changedSince(id)));
  const keep = () => run(() => page.standAs(true, id));

  async function run(work: () => Promise<void>) {
    busy = true;
    problem = false;
    try {
      await work();
      sheet = undefined;
    } catch {
      problem = true;
    } finally {
      busy = false;
    }
  }
</script>

<!-- That a change stays in this story, and the two ways out of that. -->
<div class="here">
  {#if page.isNew(id)}
    {#if forStory}<p>New, and made for this story.</p>
    {:else}<p>It is new, so {page.isLore(id) ? "its lorebook" : "your collection"} has it like this too.</p>{/if}
  {:else if !original}
    <p>It is only in this story.</p>
  {:else}
    <p>{forStory ? "Made for its story, and not among your templates. " : ""}Changes here count only in this story.</p>
    {#if page.isOwn(id)}
      <Button small onclick={() => (sheet = "take")}>Also change the original</Button>
      <Button small onclick={() => (sheet = "back")}>Back to the original</Button>
    {/if}
  {/if}
  {#if forStory}<Button small icon="pin" {busy} onclick={() => (asks ? (sheet = "keep") : keep())}>Keep in Yours</Button>{/if}
  <UndoButton at={`${id}/own`} last={page.changedAt} what="that" onclick={() => page.undo()} />
</div>
{#if written.length}
  <div class="written">
    <Fold title="What the Scribe changed" count={written.length}>
      <WrittenDown items={written} onundo={(change, undone) => run(() => page.answer(change, !undone))} />
    </Fold>
  </div>
{/if}
{#if problem && !sheet}<Notice look="problem">That did not work. Nothing has changed. Try again in a moment.</Notice>{/if}

{#if piece && sheet}
  <Dialog
    wide
    open
    title={{ take: "Also change the original", back: "Back to the original", keep: "Keep in Yours" }[sheet]}
    onclose={() => (sheet = undefined)}
  >
    <p>
      {#if sheet === "take"}
        The original then says what this story says, and so does every story that has no version of its own.
      {:else if sheet === "keep"}
        It is kept as this story has it now. Every other story that has no version of its own then says the same.
      {:else}
        This story then follows the original again. What it says here goes, for the whole story.
      {/if}
    </p>
    {#if sheet !== "back" && page.changedSince(id)}
      <div class="gap">
        <Notice look="warning" title="The original has changed since">
          What was changed there goes, where this story says something else.
        </Notice>
      </div>
    {/if}
    {#if all.length}<TwoTexts {all} goes={sheet === "back" ? "story" : "original"} />{:else}<p>Both say the same.</p>{/if}
    {#if problem}<div class="gap"><Notice look="problem">That did not work. Nothing has changed. Try again in a moment.</Notice></div>{/if}
    {#snippet actions()}
      <Button onclick={() => (sheet = undefined)}>Leave it</Button>
      {#if sheet === "take"}
        <Button look="main" {busy} onclick={() => run(() => page.alsoOriginal(id))}>Change the original</Button>
      {:else if sheet === "keep"}
        <Button look="main" {busy} onclick={keep}>Keep in Yours</Button>
      {:else}
        <Button look="main" {busy} onclick={() => run(() => page.backToOriginal(id))}>Back to the original</Button>
      {/if}
    {/snippet}
  </Dialog>
{/if}

<style>
  .here {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    margin: 0 0 18px;
  }
  .here p {
    flex-basis: 100%;
    margin: 0;
    color: var(--mut);
    font-size: 14px;
  }
  .written {
    margin-bottom: 22px;
  }
  .gap {
    margin-top: 14px;
  }
</style>
