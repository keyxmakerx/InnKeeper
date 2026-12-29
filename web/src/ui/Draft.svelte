<script lang="ts">
  import type { Snippet } from "svelte";
  import "./control.css";
  import { SvelteSet } from "svelte/reactivity";
  import Button from "./Button.svelte";
  import type { DraftField } from "./draft";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  import Notice from "./Notice.svelte";
  import Portrait from "./Portrait.svelte";
  import type { Accent } from "./theme";

  type Props = {
    title: string;
    src?: string;
    accent?: Accent;
    fields: readonly DraftField[];
    /**
     * Nothing changes before `state` is "kept". Whoever uses this applies that
     * field and no other.
     */
    onchange: (field: DraftField) => void;
    /** It is still being written, so nothing keeps all of it yet. */
    writing?: boolean;
    /** The AI can still refuse it, so it is only for reading. The buttons are there and wait, or
     * all below would move as they come. */
    coming?: boolean;
    /** Shows a long draft as a list whose parts open. Not after a stranger's text was read. */
    folds?: boolean;
    /** Something to know before keeping it, such as that it was made after reading a private story. */
    note?: string;
    /** Draws the title, names and texts, for an app that reveals characters nobody can see. */
    words?: Snippet<[text: string]>;
    /** Below the text of a field, such as a way to hear a voice. */
    more?: Snippet<[field: DraftField]>;
    /** At the end: where it goes, a way to open what was kept, or why something was not saved. */
    foot?: Snippet;
  };

  let { title, src, accent = "purple", fields, onchange, writing = false, coming = false, folds = true, note, words = plain, more, foot }: Props = $props();
  let editing = $state<string>();
  let panel: HTMLElement;
  /** More parts than this are a list. */
  const MOST_OPEN = 4;

  const open = $derived(fields.filter((field) => !field.state));
  const isList = $derived(folds && fields.length > MOST_OPEN);
  /** Those of a list that the person opened. */
  const opened = new SvelteSet<string>();
  const isShown = (field: DraftField) => !isList || opened.has(field.id) || (!!field.look && !field.state);
  const folded = $derived(fields.filter((field) => !isShown(field)));

  /** These are kept only by their own button, and stand under the one for all. */
  const alone = $derived(fields.filter((field) => field.alone));
  const together = $derived(fields.filter((field) => !field.alone));
  const taken = $derived(open.filter((field) => !field.alone));
  const which = $derived(open.length === 1 ? "it" : open.length < fields.length ? "the rest" : "all");
  const but = $derived(open.length - taken.length);

  /** Nothing is left to decide, so one line stands for all of it until it is opened again. */
  let unfolded = $state(false);
  const isDone = $derived(fields.length > 1 && !open.length);
  const isOneLine = $derived(isDone && !unfolded);
  const outcome = $derived.by(() => {
    const kept = fields.filter(({ state }) => state === "kept").length;
    if (kept === fields.length) return "Kept";
    return kept ? `${kept} kept, ${fields.length - kept} thrown away` : "Thrown away";
  });

  /** The button that was pressed goes away. */
  function focusNext(within = "[data-field]") {
    requestAnimationFrame(() => {
      const next = panel.querySelector<HTMLElement>(`${within} button`) ?? panel.querySelector<HTMLElement>("header button");
      next?.focus();
    });
  }
  function decide(field: DraftField, state: DraftField["state"]) {
    if (editing === field.id) editing = undefined;
    // Whoever takes something back goes on with the rest of it.
    unfolded = !state;
    onchange({ ...field, state });
    focusNext(`[data-field="${CSS.escape(field.id)}"]`);
  }
  function rest(those: readonly DraftField[], state: DraftField["state"]) {
    editing = undefined;
    unfolded = false;
    for (const field of those) onchange({ ...field, state });
    focusNext();
  }
  function toggle(id: string) {
    if (!opened.delete(id)) opened.add(id);
  }
</script>

{#snippet plain(text: string)}{text}{/snippet}

{#snippet part(field: DraftField)}
  {const shown = $derived(isShown(field))}
  <div class={["field", field.state]} data-field={field.id}>
    <div class="name">
      {#if isList && (field.state || !field.look)}
        <button type="button" class="line" aria-expanded={shown} onclick={() => toggle(field.id)}>
          <Icon name="next" />
          <span>
            <b>{@render words(field.name)}</b>
            {#if !field.state}<small>{field.before ? "Changed" : "New"}</small>{/if}
            {#if !shown && field.state !== "gone"}<span class="first">{@render words(field.text)}</span>{/if}
          </span>
        </button>
      {:else}<b>{@render words(field.name)}</b>{/if}
      {#if field.state}
        <button type="button" class="undo" onclick={() => decide(field, undefined)}>{field.state === "kept" ? "Kept" : "Thrown away"}. Undo</button>
      {:else if shown}
        <span class="ways">
          {#if !field.fixed}<IconButton icon="edit" label="Change {field.name}" pressed={editing === field.id} disabled={coming} onclick={() => (editing = editing === field.id ? undefined : field.id)} />{/if}
          <IconButton icon="remove" label="Throw away {field.name}" disabled={coming} onclick={() => decide(field, "gone")} />
          <IconButton icon="done" label="Keep {field.name}" disabled={coming} onclick={() => decide(field, "kept")} />
        </span>
      {/if}
    </div>
    {#if field.state !== "gone" && (shown || !field.state)}
      <!-- Also while it is folded, because all of them can be kept without being opened. -->
      {#if field.reader}<p class="reader">Read by: {field.reader}</p>{/if}
      {#if field.hint}<p class="reader">{field.hint}</p>{/if}
      {#if field.known}<p class="reader">Known to: {@render words(field.known)}</p>{/if}
    {/if}
    {#if shown && field.state !== "gone"}
      {#if field.before && !field.state}<p class="before"><span class="unseen">Now: </span><del>{@render words(field.before)}</del></p>{/if}
      {#if editing === field.id}
        <textarea autocomplete="off" class="control" rows="3" aria-label="{field.name}, draft" value={field.text} oninput={(event) => onchange({ ...field, text: event.currentTarget.value })}></textarea>
      {:else}<p class="text">{@render words(field.text)}</p>{/if}
      {#if more}{@render more(field)}{/if}
    {/if}
  </div>
{/snippet}

{#snippet ways()}
  <div class="all">
    {#if taken.length}
      <Button small look="main" disabled={writing} onclick={() => rest(taken, "kept")}>Keep {which}{but ? ` but ${but}` : ""}</Button>
    {/if}
    <Button small disabled={writing} onclick={() => rest(open, "gone")}>Throw {which} away</Button>
  </div>
{/snippet}

<!-- What the assistant wrote, in full. -->
<section aria-label="Draft: {title}" class={{ list: isList }} bind:this={panel}>
  <header>
    <Portrait name={title} {src} {accent} />
    <div><small>{isDone ? outcome : coming ? "Draft, to keep in a moment" : "Draft"}</small><h3>{@render words(title)}</h3></div>
    {#if isDone}
      <button type="button" class="undo" aria-expanded={unfolded} onclick={() => (unfolded = !unfolded)}>{unfolded ? "Fold up" : "Show"}<span class="unseen"> what became of {title}</span></button>
    {/if}
  </header>
  {#if !isOneLine}
    {#if note}<div class="note"><Notice look="warning">{note}</Notice></div>{/if}
    {#if isList && open.length}
      <div class="all">
        <span class="count">{fields.length} parts</span>
        <Button small onclick={() => { if (folded.length) for (const { id } of folded) opened.add(id); else opened.clear(); }}>{folded.length ? "Open all" : "Fold up"}</Button>
      </div>
    {/if}
    {#each together as field (field.id)}{@render part(field)}{/each}
    {#if taken.length}{@render ways()}{/if}
    {#if but}<p class="alone">{but === 1 ? "Look at this one yourself:" : "Look at these yourself:"}</p>{/if}
    {#each alone as field (field.id)}{@render part(field)}{/each}
    {#if but && !taken.length}{@render ways()}{/if}
  {/if}
  {#if foot}<div class="foot">{@render foot()}</div>{/if}
</section>

<style>
  section {
    overflow: hidden;
    border: 1.5px dashed var(--edge);
    border-radius: var(--r-big);
    background: var(--panel);
  }
  header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 14px;
  }
  small {
    color: var(--mut);
    font-size: 13px;
  }
  h3 {
    font: 700 21px/1.1 var(--head);
    overflow-wrap: anywhere;
  }
  .note {
    padding: 0 14px 12px;
  }
  .field {
    padding: 6px 14px 12px;
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .kept {
    background: linear-gradient(100deg, color-mix(in srgb, var(--ok) 13%, var(--panel)), var(--panel) 90%);
  }
  .gone {
    padding-bottom: 6px;
    color: var(--mut);
  }
  .gone b {
    text-decoration: line-through;
  }
  .name {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 40px;
  }
  b {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .ways {
    display: flex;
    flex: none;
    margin-right: -8px;
  }
  header > div {
    flex: 1;
    min-width: 0;
  }
  .line {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    min-width: 0;
    min-height: 44px;
    text-align: left;
  }
  .line > span {
    min-width: 0;
  }
  .line > :global(svg) {
    flex: none;
    width: 16px;
    color: var(--mut);
    transition: rotate 0.2s var(--ease);
  }
  .line[aria-expanded="true"] > :global(svg) {
    rotate: 90deg;
  }
  .line:hover b {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  .first {
    display: block;
    overflow: hidden;
    color: var(--mut);
    font-size: 15px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .list .field {
    padding-block: 4px 8px;
  }
  /* In line with the words after the arrow. */
  .list .reader {
    padding-left: 24px;
  }
  .count {
    align-self: center;
    margin-right: auto;
    color: var(--mut);
    font-size: 14px;
  }
  .alone {
    padding: 12px 14px 4px;
    color: var(--mut);
    font-size: 14px;
  }
  .undo {
    flex: none;
    min-height: 40px;
    font-size: 14px;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .text,
  .before {
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .reader {
    margin: 0 0 4px;
    color: var(--mut);
    font-size: 14px;
  }
  .before {
    margin-bottom: 6px;
    color: var(--mut);
  }
  textarea {
    field-sizing: content;
    padding: 9px 12px;
  }
  .foot {
    padding: 12px 14px;
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .all {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 12px 14px;
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  @media (max-width: 640px) {
    .undo {
      min-height: 44px;
    }
  }
</style>
