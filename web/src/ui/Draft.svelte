<script lang="ts">
  import type { Snippet } from "svelte";
  import "./control.css";
  import Button from "./Button.svelte";
  import type { DraftField } from "./draft";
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
    /** After reading something from a stranger, each field is decided by itself. */
    single?: boolean;
    /** Something to know before keeping it, such as that it was made after reading a private story. */
    note?: string;
    /** Draws the title, names and texts, for an app that reveals characters nobody can see. */
    words?: Snippet<[text: string]>;
    /** Below the text of a field, such as a way to hear a voice. */
    more?: Snippet<[field: DraftField]>;
    /** At the end: where it goes, a way to open what was kept, or why something was not saved. */
    foot?: Snippet;
  };

  let { title, src, accent = "purple", fields, onchange, single = false, note, words = plain, more, foot }: Props = $props();
  let editing = $state<string>();
  let panel: HTMLElement;
  const open = $derived(fields.filter((field) => !field.state));

  const which = $derived(open.length === 1 ? "it" : open.length < fields.length ? "the rest" : "all");

  function decide(field: DraftField, state: DraftField["state"]) {
    if (editing === field.id) editing = undefined;
    onchange({ ...field, state });
    // The button that was pressed goes away.
    requestAnimationFrame(() => panel.querySelector<HTMLElement>(`[data-field="${CSS.escape(field.id)}"] button`)?.focus());
  }
  function rest(state: DraftField["state"]) {
    editing = undefined;
    for (const field of open) onchange({ ...field, state });
    requestAnimationFrame(() => panel.querySelector<HTMLElement>("[data-field] button")?.focus());
  }
</script>

{#snippet plain(text: string)}{text}{/snippet}

<!-- What the assistant wrote, in full. -->
<section aria-label="Draft: {title}" bind:this={panel}>
  <header><Portrait name={title} {src} {accent} /><div><small>Draft</small><h3>{@render words(title)}</h3></div></header>
  {#if note}<div class="note"><Notice look="warning">{note}</Notice></div>{/if}
  {#each fields as field (field.id)}
    <div class={["field", field.state]} data-field={field.id}>
      <div class="name">
        <b>{@render words(field.name)}</b>
        {#if field.state}
          <button type="button" class="undo" onclick={() => decide(field, undefined)}>{field.state === "kept" ? "Kept" : "Thrown away"}. Undo</button>
        {:else}
          <span>
            {#if !field.fixed}<IconButton icon="edit" label="Change {field.name}" pressed={editing === field.id} onclick={() => (editing = editing === field.id ? undefined : field.id)} />{/if}
            <IconButton icon="remove" label="Throw away {field.name}" onclick={() => decide(field, "gone")} />
            <IconButton icon="done" label="Keep {field.name}" onclick={() => decide(field, "kept")} />
          </span>
        {/if}
      </div>
      {#if field.state !== "gone"}
        {#if field.reader}<p class="reader">Read by: {field.reader}</p>{/if}
        {#if field.known}<p class="reader">Known to: {@render words(field.known)}</p>{/if}
        {#if field.before && !field.state}<p class="before"><span class="unseen">Now: </span><del>{@render words(field.before)}</del></p>{/if}
        {#if editing === field.id}
          <textarea autocomplete="off" class="control" rows="3" aria-label="{field.name}, draft" value={field.text} oninput={(event) => onchange({ ...field, text: event.currentTarget.value })}></textarea>
        {:else}<p class="text">{@render words(field.text)}</p>{/if}
        {#if more}{@render more(field)}{/if}
      {/if}
    </div>
  {/each}
  {#if open.length && (!single || fields.length === 1)}
    <div class="all">
      <Button small look="main" onclick={() => rest("kept")}>Keep {which}</Button>
      <Button small onclick={() => rest("gone")}>Throw {which} away</Button>
    </div>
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
  .name > span {
    display: flex;
    margin-right: -8px;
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
    margin: -4px 0 6px;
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
