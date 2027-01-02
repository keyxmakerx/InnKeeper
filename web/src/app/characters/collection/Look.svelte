<script lang="ts">
  import { untrack } from "svelte";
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
  import { address } from "../../shell/address";
  import { screens } from "../../shell/screens";
  import { asPng } from "../pictures.svelte";
  import Drafted from "../Drafted.svelte";
  import { type Marked, marked } from "../drafted";
  import PieceText from "../PieceText.svelte";
  import Losing from "../Losing.svelte";
  import LosingActions from "../LosingActions.svelte";
  import { calledHome, homesOf } from "../homes";
  import { whenMade, withCapital } from "../made";
  import { type Closed, closedFor, removeOriginal, StoriesClosed, whyNotRemoved } from "../removing";
  import ForGood from "../trash/ForGood.svelte";
  import { NO_ROOM, NoRoom, throwOne } from "../trash/throwing";
  import Shown from "../Shown.svelte";
  import { behind } from "../ties";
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
    /** The user plays them. A file or a share is for characters. */
    persona?: boolean;
    src?: string;
    /** Where it came from, if another one has the same name. */
    origin?: string;
    /** Where whom their ties lead to is looked for. */
    known?: readonly Piece[];
    uses: () => Promise<number>;
    /** Where it stands: among the templates, or with the stories it was made for. */
    stands?: { template: boolean; line: string; onmove: () => Promise<void> };
    /** From their page, for what can be done with them as a whole. */
    whole?: boolean;
    onclose: () => void;
  };
  let { data, piece, book, moreBooks, lore, persona, src, origin, known = [], uses, stands, whole = false, onclose }: Props = $props();

  // Closed before it goes away, so that focus returns to where it was.
  let open = $state(true);
  const close = () => (open = false);
  /** What is not done every day stands behind one button. */
  let more = $state(untrack(() => whole));
  let doing = $state<"look" | "export" | "delete">("look");
  /** Sections for no AI that go into the file, and others that stay out. */
  let include = $state<string[]>([]);
  let exclude = $state<string[]>([]);
  let withBook = $state(true);
  let format = $state<"png" | "json">("png");
  let busy = $state(false);
  let failed = $state("");
  let used = $state<number>();
  /** Not into the trash can. */
  let forGood = $state(false);
  /** The scenes that lose it. Each is named, because they keep no copy. */
  let losing = $state.raw<readonly string[]>([]);
  /** Stories that would lose it, because they do not open. */
  let closed = $state.raw<readonly Closed[]>([]);

  const listed = new Intl.ListFormat("en", { type: "conjunction" });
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

  /** Written by the assistant after it read private things, and not read over yet. */
  const unread = $derived.by(() => {
    if (doing !== "export") return [];
    const its: Marked[] = piece ? [{ collection: "character", parent: null, content: piece }] : [];
    if (book && (withBook || !piece)) {
      const parent = book.book.id;
      its.push({ collection: "lorebook", parent: null, content: book.book });
      for (const content of book.pieces) its.push({ collection: "lore", parent, content });
    }
    return marked(its);
  });

  const all = $derived([...(piece ? [piece] : []), ...(book?.pieces ?? [])]);
  const ties = $derived(behind(all, all.flatMap(({ ties = [] }) => ties.map(({ id }) => id)), known));
  const titles = $derived(
    new Map([
      ...all.flatMap((one) =>
        one.sections.map(({ id, title }) => [id, `${title || "Untitled"}${one === piece ? "" : ` (${one.name})`}`] as const),
      ),
      ...ties.map(({ id, label }) => [id, label] as const),
    ]),
  );

  /** All that a ticked tie gives away beside its name, by its id. */
  const saying = $derived(
    new Map(ties.map(({ id, line, reader, hidden }) => [id, hidden ? "Their page says what it is." : [line, readerNames[reader]].filter(Boolean).join(" · ")])),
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

  /** What becomes of the limits and wishes of a persona that stories still use. */
  const goes = $derived.by(() => {
    const limits = piece?.limits.length ? `Its limits stay in ${used === 1 ? "that story" : "those stories"}` : "";
    const wishes = piece?.wishes.length ? "its secret wishes go with it" : "";
    if (limits && wishes) return `${limits}, and ${wishes}.`;
    return limits ? `${limits}.` : wishes && "Its secret wishes go with it.";
  });

  const back = () => ((doing = "look"), (failed = ""));

  async function move() {
    busy = true;
    failed = "";
    try {
      await stands!.onmove();
      close();
    } catch {
      failed = "Your browser did not let InnKeeper keep it. Try again.";
    } finally {
      busy = false;
    }
  }

  const made = $derived(whenMade(piece?.made));

  async function askToDelete() {
    doing = "delete";
    used = undefined;
    closed = [];
    const homes = homesOf(data).then((all) => all.flatMap((one) => (one.what === "scene" && one.uses.has(id) ? [calledHome(one, all)] : [])));
    [used, closed, losing] = await Promise.all([uses(), closedFor(data, id), homes]);
  }

  async function remove() {
    busy = true;
    failed = "";
    try {
      // Only those that the window names.
      await (forGood ? removeOriginal : throwOne)(data, id, closed.map(({ id }) => id));
      close();
    } catch (error) {
      if (error instanceof StoriesClosed) closed = [...closed, ...error.stories];
      else failed = error instanceof NoRoom ? NO_ROOM : whyNotRemoved(error);
      busy = false;
    }
  }
</script>

{#snippet kept()}
  {#if stands && !stands.template}
    <div class="stands">
      <p><Shown text={stands.line} /></p>
      <Button small icon="pin" {busy} onclick={move}>Keep in Yours</Button>
    </div>
  {/if}
{/snippet}

<Dialog bind:open wide {title} {onclose}>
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
        {#if origin}<p class="note"><Shown text={origin} /></p>{/if}
        {#if piece.creator && !origin?.endsWith(piece.creator)}<p class="note">Made by <Shown text={piece.creator} /></p>{/if}
        {#if made}<p class="note">{withCapital(made)}</p>{/if}
      </div>
    </div>
    {@render kept()}
    <PieceText {piece} />
  {:else if doing === "look" && book}
    <p><Shown text={book.book.summary || `${book.pieces.length} entries of lore.`} /></p>
    {@render kept()}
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
          hint={saying.get(section)}
          bind:checked={() => include.includes(section), (on) => (include = change(include, section, on))}
        />
      {/each}
    {/if}
    {#if offered?.tiesLeftOut.length}
      <h3>Left out, because they lead to somebody who isn’t in the file</h3>
      {#each offered.tiesLeftOut as tie (tie)}
        <Switch
          look="box"
          label="Put in: {titles.get(tie) ?? 'a connection'}"
          hint={saying.get(tie)}
          bind:checked={() => include.includes(tie), (on) => (include = change(include, tie, on))}
        />
      {/each}
    {/if}
    {#if offered?.onlyHere.length}
      <h3>Other programs do not show these, but anyone can read them in the file</h3>
      {#each offered.onlyHere as section (section)}
        <Switch
          look="box"
          label="Put in: {titles.get(section) ?? 'a section'}"
          hint={saying.get(section)}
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
    <Drafted {data} {unread} />
    {#if !written}<Notice look="problem">This cannot be made into a file.</Notice>{/if}
  {:else}
    <p role="status">
      {#if used === undefined}Looking for stories that use it…
      {:else if used}
        {used === 1
          ? "One story uses it, and keeps a copy of its own."
          : `${used} stories use it, and each keeps a copy of its own.`}
      {:else if !closed.length}No story uses it.{/if}
      {#if used && goes}{goes}{/if}
    </p>
    {#if losing.length}
      <Notice look="warning" title={losing.length === 1 ? "One scene loses it" : `${losing.length} scenes lose it`}>
        <Shown text={`${withCapital(listed.format(losing))} ${losing.length === 1 ? "stays, but without it" : "stay, but without it"}.`} />
      </Notice>
    {/if}
    {#if !piece}<p>Its {book!.pieces.length} entries of lore go with it.</p>{/if}
    {#if known.some(({ ties = [] }) => ties.some(({ to }) => to !== null && [piece?.id, book?.book.id].includes(to)))}<p>The connections of others keep the name.</p>{/if}
    <ForGood bind:checked={forGood} disabled={busy} />
    {#if closed.length}<Losing stories={closed} {name} />{/if}
  {/if}
  {#if failed}<Notice look="problem">{failed}</Notice>{/if}

  {#snippet actions()}
    {#if doing === "look" && (more || persona)}
      {#if !lore}<Button icon="remove" onclick={askToDelete}>Delete</Button>{/if}
      {#if !lore && !persona}
        {#if stands?.template}<Button {busy} onclick={move}>Only for its stories</Button>{/if}
        <Button onclick={() => (doing = "export")}>Save as a file</Button>
        <Button href={address.share(piece ? "character" : "lorebook", id)}>Share privately</Button>
        {#if !whole}<Button onclick={() => (more = false)}>Back</Button>{/if}
      {:else if !whole && screens.change}
        <Button look="main" icon="edit" href={address.change(id)}>Change</Button>
      {/if}
    {:else if doing === "look"}
      {const begins = $derived(screens.write !== undefined && !!piece?.voice)}
      {#if !lore}<Button onclick={() => (more = true)}>Share, save or delete</Button>{/if}
      {#if screens.change}
        <Button look={begins ? "plain" : "main"} icon="edit" href={address.change(id)}>Change</Button>
      {/if}
      {#if begins}<Button look="main" icon="play" href={address.newStory(id)}>Begin a story</Button>{/if}
    {:else if doing === "delete" && closed.length}
      {#key closed}<LosingActions {busy} onkeep={back} ondelete={remove} />{/key}
    {:else}
      <Button onclick={back}>Back</Button>
      {#if doing === "export"}
        <Button look="main" {busy} disabled={!written || unread.length > 0} onclick={save}>Save the file</Button>
      {:else}
        <Button look="danger" {busy} disabled={used === undefined} onclick={remove}>{forGood ? "Delete for good" : "Delete it"}</Button>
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
  .stands {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 14px;
    margin: 12px 0;
  }
  .stands p {
    margin: 0;
    color: var(--mut);
    overflow-wrap: anywhere;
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
  ul {
    margin: 8px 0 0;
    padding-left: 20px;
    overflow-wrap: anywhere;
  }
</style>
