<script lang="ts">
  import { EngineError } from "../../../engine";
  import type { ImportedBook } from "../../../engine/types/ImportedBook";
  import type { Piece } from "../../../protocol/Piece";
  import Button from "../../../ui/Button.svelte";
  import Dialog from "../../../ui/Dialog.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import Portrait from "../../../ui/Portrait.svelte";
  import { readerNames } from "../../../ui/readers";
  import Segments from "../../../ui/Segments.svelte";
  import Switch from "../../../ui/Switch.svelte";
  import type { Data } from "../../data";
  import type { Subject } from "../../share/gather";
  import { asPng } from "../pictures.svelte";
  import Shown from "../Shown.svelte";
  import { download, writeBook, without, writeCharacter, type Written } from "./files";

  type Props = {
    data: Data;
    /** A character with the lorebook that goes along, or a lorebook. */
    piece?: Piece;
    book?: ImportedBook;
    /** The character has more lorebooks. Files have room for one. */
    moreBooks?: boolean;
    /** Lore is saved and deleted with its lorebook. */
    lore?: boolean;
    src?: string;
    uses: () => Promise<number>;
    onclose: () => void;
    /** Shares it with one person. */
    onshare: (subject: Subject) => void;
  };
  let { data, piece, book, moreBooks, lore, src, uses, onclose, onshare }: Props = $props();

  /** Who reads what an event waits for. */
  const WATCHER = "Only the AI that watches for it, if you turn that on";

  // Closed before it goes away, so that focus returns to where it was.
  let open = $state(true);
  const close = () => (open = false);
  /** Only after the dialog has closed, because that moves the focus. */
  let sharing = false;
  function share() {
    sharing = true;
    close();
  }
  function closed() {
    // Nothing of it is left to read once it has closed.
    const subject: Subject = piece ? { character: id } : { lorebook: id };
    onclose();
    if (sharing) onshare(subject);
  }
  let doing = $state<"look" | "export" | "delete">("look");
  /** Sections for no AI that go into the file, and others that stay out. */
  let include = $state<string[]>([]);
  let exclude = $state<string[]>([]);
  let withBook = $state(true);
  let format = $state<"png" | "json">("png");
  let busy = $state(false);
  let failed = $state("");
  let used = $state<number>();

  const name = $derived(piece?.name ?? book!.book.name);
  const id = $derived(piece?.id ?? book!.book.id);
  const title = $derived({ look: name, export: `Save ${name} as a file`, delete: `Delete ${name}?` }[doing]);

  function write(
    include: string[],
    exclude: string[],
    picture?: Uint8Array,
  ): Written | undefined {
    const cut = (one: Piece) => without(one, exclude);
    const lorebook = book && { ...book, pieces: book.pieces.map(cut) };
    try {
      return piece
        ? writeCharacter(cut(piece), withBook ? lorebook : undefined, include, picture)
        : writeBook(lorebook!, include);
    } catch (error) {
      if (error instanceof EngineError) return undefined;
      throw error;
    }
  }
  const offered = $derived(doing === "export" ? write([], []) : undefined);
  const written = $derived(doing === "export" ? write(include, exclude) : undefined);

  const titles = $derived(
    new Map(
      [...(piece ? [piece] : []), ...(book?.pieces ?? [])].flatMap((one) =>
        one.sections.map((section) => [
          section.id,
          `${section.title || "Untitled"}${one === piece ? "" : ` (${one.name})`}`,
        ]),
      ),
    ),
  );

  const change = (list: string[], section: string, add: boolean) =>
    add ? [...list, section] : list.filter((one) => one !== section);

  async function save() {
    busy = true;
    failed = "";
    try {
      const withPicture = piece?.picture && format === "png";
      const picture = withPicture ? await asPng(await data.loadPicture(piece.picture!)) : undefined;
      const file = write(include, exclude, picture);
      if (!file) throw new Error();
      download(file);
      close();
    } catch {
      failed = "The file could not be made. The picture needs a connection. Without it, choose text only.";
    } finally {
      busy = false;
    }
  }

  async function askToDelete() {
    doing = "delete";
    used = undefined;
    used = await uses();
  }

  async function remove() {
    busy = true;
    try {
      await data.remove(id);
      close();
    } catch {
      failed = "It could not be deleted. Try again.";
      busy = false;
    }
  }
</script>

{#snippet section(title: string, reader: string, text: string)}
  <section>
    <h3><Shown text={title || "Untitled"} /></h3>
    <p class="note">{reader}</p>
    <p class="text"><Shown {text} /></p>
  </section>
{/snippet}

<Dialog bind:open wide {title} onclose={closed}>
  {#if doing === "look" && piece}
    <div class="top">
      {#if piece.voice}<Portrait name={piece.name} {src} accent={piece.accent ?? "gray"} size="large" />{/if}
      <div>
        <p><Shown text={piece.summary || "Nothing says what it is in one line."} /></p>
        {#if piece.summary}
          <p class="note">
            {piece.spoiler ? readerNames.narrator : readerNames.everyone} may be told this line
          </p>
        {/if}
        {#if piece.tags.length}<p class="note"><Shown text={piece.tags.join(", ")} /></p>{/if}
        {#if piece.creator}<p class="note">Made by <Shown text={piece.creator} /></p>{/if}
      </div>
    </div>
    {#if piece.voice?.called}
      {@render section("Called", readerNames.everyone, piece.voice.called)}
    {/if}
    {#each piece.sections as { id, title, reader, text } (id)}
      {@render section(title, readerNames[reader], text)}
    {/each}
    {#if piece.usage.words.any.length}
      {@render section("Comes in when one of these is said", "", piece.usage.words.any.join(", "))}
    {/if}
    {#if piece.usage.words.also.length}
      {@render section("Together with", "", piece.usage.words.also.join(", "))}
    {/if}
    {#each piece.plan?.starts ?? [] as start, at (at)}
      {#if "reached" in start}
        {@render section("Starts when this has happened", WATCHER, start.reached.point)}
      {:else if "words" in start}
        {@render section("Starts when one of these is said", "", [...start.words.any, ...start.words.also].join(", "))}
      {/if}
    {/each}
    {#each piece.plan?.outcomes ?? [] as { id, point, fact, unnoticed } (id)}
      {const reader = $derived(unnoticed ? readerNames.narrator : readerNames.everyone)}
      {@render section("Can end like this", fact ? WATCHER : reader, point)}
      {#if fact}{@render section("What is remembered then", reader, fact)}{/if}
    {/each}
    {#if piece.voice?.examples}
      {@render section("Lines that show how they talk", readerNames.character, piece.voice.examples)}
    {/if}
    {#each piece.voice?.openings ?? [] as { id, title, text } (id)}
      {@render section(title || "First message", "Shown when a story begins", text)}
    {/each}
  {:else if doing === "look" && book}
    <p><Shown text={book.book.summary || `${book.pieces.length} entries of lore.`} /></p>
    <ul>
      {#each book.pieces as one (one.id)}<li><Shown text={one.name} /></li>{/each}
    </ul>
  {:else if doing === "export"}
    {#if piece?.picture}
      <Segments
        label="Kind of file"
        options={[
          { value: "png", label: "Picture with the character in it" },
          { value: "json", label: "Text only" },
        ]}
        bind:value={format}
      />
    {/if}
    <p>SillyTavern and other programs read this file. Whoever gets it can read all of it.</p>
    {#if piece && book}
      <Switch
        look="box"
        label="Put in their lorebook: {book.book.name}"
        hint={book.pieces.length === 1 ? "1 entry of lore" : `${book.pieces.length} entries of lore`}
        bind:checked={withBook}
      />
    {/if}
    {#if offered?.leftOut.length}
      <h3>Left out, because no AI may read it</h3>
      {#each offered.leftOut as section (section)}
        <Switch
          look="box"
          label="Put in: {titles.get(section) ?? 'a note'}"
          bind:checked={() => include.includes(section), (on) => (include = change(include, section, on))}
        />
      {/each}
    {/if}
    {#if offered?.onlyHere.length}
      <h3>Other programs do not show these, but anyone can read them in the file</h3>
      {#each offered.onlyHere as section (section)}
        <Switch
          look="box"
          label="Put in: {titles.get(section) ?? 'a section'}"
          bind:checked={
            () => !exclude.includes(section), (on) => (exclude = change(exclude, section, !on))
          }
        />
      {/each}
    {/if}
    {#if piece?.voice && (piece.voice.ledger.lines.length || piece.voice.ledger.outfits.length)}
      <Notice title="Stays with you">
        What they begin a new story with in the Ledger, and their outfits. The file does not hold it.
      </Notice>
    {/if}
    {#if moreBooks}
      <Notice>They have more than one lorebook, and a file has room for one. Save the others by themselves.</Notice>
    {/if}
    {#if !written}<Notice look="problem">This cannot be made into a file.</Notice>{/if}
  {:else}
    <p role="status">
      {#if used === undefined}Looking for stories that use it…
      {:else if used}
        {used === 1 ? "One story uses" : `${used} stories use`} it and will go on without it.
      {:else}No story uses it.{/if}
    </p>
    <p>
      {#if !piece}Its {book!.pieces.length} entries of lore are deleted too.{/if}
      This cannot be undone.
    </p>
  {/if}
  {#if failed}<Notice look="problem">{failed}</Notice>{/if}

  {#snippet actions()}
    {#if doing === "look"}
      {#if !lore}
        <Button icon="remove" onclick={askToDelete}>Delete</Button>
        <Button onclick={() => (doing = "export")}>Save as a file</Button>
        <Button onclick={share}>Share privately</Button>
      {/if}
      <Button look="main" onclick={close}>Done</Button>
    {:else}
      <Button onclick={() => ((doing = "look"), (failed = ""))}>Back</Button>
      {#if doing === "export"}
        <Button look="main" {busy} disabled={!written} onclick={save}>Save the file</Button>
      {:else}
        <Button look="danger" {busy} disabled={used === undefined} onclick={remove}>Delete for good</Button>
      {/if}
    {/if}
  {/snippet}
</Dialog>

<style>
  .top {
    display: flex;
    align-items: center;
    gap: 18px;
  }
  h3 {
    margin: 20px 0 0;
    overflow-wrap: anywhere;
  }
  .note {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
  }
  .text {
    margin: 6px 0 0;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  ul {
    margin: 8px 0 0;
    padding-left: 20px;
    overflow-wrap: anywhere;
  }
</style>
