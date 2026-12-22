<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { Piece } from "../../protocol/Piece";
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
  import IconButton from "../../ui/IconButton.svelte";
  import SceneCard from "../../ui/SceneCard.svelte";
  import Segments from "../../ui/Segments.svelte";
  import type { Data } from "../data";
  import { address } from "../shell/address";
  import ChangeStory from "./ChangeStory.svelte";
  import { Pictures } from "./pictures.svelte";
  import { foldersOf, inShelfOrder, NOWHERE, type Place, readPlaces } from "./shelf";
  import { whenPlayed } from "./when";

  let { data }: { data: Data } = $props();

  interface Row {
    id: string;
    name: string;
    picture: string | null;
    played: number;
    place: Place;
    cast: Pick<Piece, "name" | "picture" | "accent">[];
  }
  const FACES = 4;
  const LISTED = new Set(["chat", "character", "settings"]);

  let rows = $state.raw<Row[]>([]);
  let unreadable = $state(0);
  let changing = $state.raw<Row>();
  /** "all", "archive", or the number of a folder. */
  let wanted = $state("all");
  const folders = $derived(foldersOf(rows.filter(({ place }) => !place.archived).map(({ place }) => place)));
  const views = $derived([
    { value: "all", label: "All" },
    ...folders.map((label, at) => ({ value: String(at), label })),
    ...(rows.some(({ place }) => place.archived) ? [{ value: "archive", label: "Archive" }] : []),
  ]);
  // The last story can leave a folder.
  const view = $derived(views.some(({ value }) => value === wanted) ? wanted : "all");
  const shown = $derived(
    rows.filter(({ place }) => {
      if (view === "archive" || place.archived) return view === "archive" && place.archived;
      return view === "all" || place.folder === folders[Number(view)];
    }),
  );
  const pictures = untrack(() => new Pictures(data));

  const closed = () => data.problem === "closed";

  async function read(): Promise<void> {
    if (closed()) {
      rows = [];
      return;
    }
    const chats = await data.list<SavedRoleplay>("chat");
    const open = chats.flatMap((item) => {
      const content = item.state === "open" ? item.content : item.last;
      return content ? [{ ...content, id: item.id }] : [];
    });
    const places = await readPlaces(data);
    const read = await Promise.all(open.map((one) => rowOf(one, places.get(one.id) ?? NOWHERE)));
    if (closed()) return void (rows = []);
    unreadable = chats.length - open.length;
    rows = read.sort(inShelfOrder);
  }

  async function rowOf(chat: SavedRoleplay, place: Place): Promise<Row> {
    const { id, name, picture, cast, newest } = chat;
    const last = newest ? await data.get<SavedMessage>(newest) : undefined;
    const pieces = await Promise.all(cast.map(({ piece }) => data.get<Piece>(piece)));
    return {
      id,
      name,
      picture: picture ?? null,
      place,
      played: last?.state === "open" ? last.content.written : 0,
      cast: pieces.flatMap((piece) => (piece?.state === "open" ? [piece.content] : [])),
    };
  }

  // One reading at a time, and once more if something changed in the meantime.
  let reading = false;
  let again = false;
  async function refresh() {
    again = true;
    if (reading) return;
    reading = true;
    try {
      while (again) {
        again = false;
        await read();
      }
    } catch (error) {
      if (!closed()) throw error;
      rows = [];
    } finally {
      reading = false;
    }
  }
  const forget = untrack(() => data).subscribe((changes) => {
    const ours = changes.some(({ collection }) => LISTED.has(collection));
    if (ours || closed()) void refresh();
  });
  void refresh();
  onDestroy(() => {
    forget();
    pictures.close();
  });

  $effect(() => {
    for (const { picture, cast } of shown) {
      pictures.want([picture, ...cast.slice(0, FACES).map((one) => one.picture)]);
    }
  });
</script>

{#if views.length > 1}
  <div class="views"><Segments label="Which stories" options={views} bind:value={() => view, (to) => (wanted = to)} /></div>
{/if}
{#if shown.length > 0}
  <ul>
    {#each shown as row (row.id)}
      {const { id, name, picture, played, place, cast } = $derived(row)}
      <li>
        <SceneCard
          title={name}
          line={(place.pinned ? "Pinned. " : "") + whenPlayed(played, Date.now())}
          src={pictures.src(picture)}
          cast={cast.map((one) => ({
            name: one.name,
            src: pictures.src(one.picture),
            accent: one.accent ?? undefined,
          }))}
          href={address.play(id)}
        />
        <span class="darkroom more">
          <IconButton
            icon="more"
            label="Change {name}"
            aria-haspopup="dialog"
            onclick={() => (changing = row)}
          />
        </span>
      </li>
    {/each}
  </ul>
{/if}
{#if unreadable > 0}
  <p>{unreadable === 1 ? "One story" : `${unreadable} stories`} could not be opened. Reloading the page may help.</p>
{/if}
{#if changing}
  <ChangeStory
    {data}
    story={changing}
    folders={foldersOf(rows.map(({ place }) => place))}
    onclose={() => (changing = undefined)}
  />
{/if}

<style>
  li {
    position: relative;
  }
  .more {
    position: absolute;
    top: 6px;
    right: 6px;
    border-radius: var(--r);
    background: #000a;
    color: #fff;
  }
  .views {
    overflow-x: auto;
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr));
    gap: 26px 20px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  p {
    color: var(--mut);
  }
</style>
