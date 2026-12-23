<script lang="ts">
  import { type Snippet, tick } from "svelte";
  import Button from "./Button.svelte";
  import { type Adjust, type Reader, readers as everyReader, type SectionValue } from "./readers";
  import SectionField from "./SectionField.svelte";

  type Props = {
    sections: SectionValue[];
    /** Leave out where no assistant can be used. */
    adjust?: Adjust;
    /** One line above the wishes: which AI will read the section, and a way to pick another. */
    asks?: Snippet<[section: SectionValue]>;
    /** What an empty section asks for. */
    hint?: (section: SectionValue) => string | undefined;
    /** A line below the text, for the sections that `has` gives one: in plain
     * sight, or folded behind a button. */
    more?: Snippet<[section: SectionValue]>;
    has?: (section: SectionValue) => "shown" | "folded" | undefined;
    /** Right below each text, such as advice on it. */
    below?: Snippet<[section: SectionValue]>;
    /** Who can be chosen to read a section. "character" fits only where there is one. */
    readers?: readonly Reader[];
    /** Who reads a new section. By default the narrowest: the user decides what everyone may know. */
    start?: Reader;
    /** The most there may be. */
    limit?: number;
    /** `at` is a section's id, or "sections" when one was added or removed. */
    onchange?: (sections: SectionValue[], at: string, typing: boolean) => void;
    /** Draws an `UndoButton` for the place it is given, which is an `at`. */
    undo?: Snippet<[at: string, name: string]>;
  };

  let {
    sections = $bindable(),
    adjust,
    asks,
    hint,
    more,
    has,
    below,
    readers = everyReader,
    start = "character",
    limit = Infinity,
    onchange,
    undo: undoAt,
  }: Props = $props();

  let list: HTMLElement;
  let foot: HTMLElement;
  let said = $state("");

  function set(next: SectionValue[], at = "sections", typing = false) {
    // Told first, so that the caller can still see what it was.
    onchange?.(next, at, typing);
    sections = next;
  }

  const nameOf = (section: SectionValue) => section.title.trim() || "Untitled section";

  async function add() {
    const section: SectionValue = {
      id: crypto.randomUUID(),
      title: "",
      text: "",
      reader: start,
      locked: false,
    };
    set([...sections, section]);
    await tick();
    list.lastElementChild?.querySelector("input")?.focus();
  }

  async function move(from: number, by: -1 | 1) {
    const to = from + by;
    const next = [...sections];
    const [section] = next.splice(from, 1);
    if (!section || to < 0 || to > next.length) return;
    next.splice(to, 0, section);
    set(next);
    said = `${nameOf(section)} is now ${to + 1} of ${next.length}.`;
    // Moving it on the page drops the focus, so put it back.
    await tick();
    list.children[to]?.querySelector<HTMLElement>(`[data-move="${by}"]`)?.focus();
  }

  async function remove(at: number) {
    const section = sections[at];
    if (!section) return;
    set(sections.filter((_, index) => index !== at));
    said = `${nameOf(section)} is removed.`;
    await tick();
    foot.querySelector("button")?.focus();
  }
</script>

<div class="editor">
  <ol bind:this={list} aria-label="Sections">
    {#each sections as section, index (section.id)}
      <li>
        <SectionField
          {section}
          {adjust}
          {asks}
          hint={hint?.(section)}
          {more}
          has={has?.(section)}
          {below}
          {readers}
          first={index === 0}
          last={index === sections.length - 1}
          onchange={(changed, typing) =>
            set(
              sections.map((other) => (other.id === changed.id ? changed : other)),
              changed.id,
              typing,
            )}
          onmove={(by) => move(index, by)}
          onremove={() => remove(index)}
        >
          {#snippet undo()}{@render undoAt?.(section.id, nameOf(section))}{/snippet}
        </SectionField>
      </li>
    {/each}
  </ol>
  <!-- Undo comes first here, so that it gets the focus after removing one. -->
  <div class="foot" bind:this={foot}>
    {@render undoAt?.("sections", "the sections")}
    {#if sections.length < limit}<Button small icon="add" onclick={add}>Add a section</Button>{/if}
  </div>
  <p class="unseen" role="status">{said}</p>
</div>

<style>
  .editor {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 20px;
  }
  ol {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
</style>
