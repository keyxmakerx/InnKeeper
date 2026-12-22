<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { Piece } from "../../protocol/Piece";
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
  import SceneCard from "../../ui/SceneCard.svelte";
  import type { Data } from "../data";
  import { address } from "../shell/address";
  import { Pictures } from "./pictures.svelte";
  import { whenPlayed } from "./when";

  let { data }: { data: Data } = $props();

  interface Row {
    id: string;
    name: string;
    picture: string | null;
    played: number;
    cast: Pick<Piece, "name" | "picture" | "accent">[];
  }
  const FACES = 4;

  let rows = $state.raw<Row[]>([]);
  let unreadable = $state(0);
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
    const read = await Promise.all(open.map(rowOf));
    if (closed()) return void (rows = []);
    unreadable = chats.length - open.length;
    rows = read.sort((a, b) => b.played - a.played);
  }

  async function rowOf({ id, name, picture, cast, newest }: SavedRoleplay): Promise<Row> {
    const last = newest ? await data.get<SavedMessage>(newest) : undefined;
    const pieces = await Promise.all(cast.map(({ piece }) => data.get<Piece>(piece)));
    return {
      id,
      name,
      picture: picture ?? null,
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
    const ours = changes.some(({ collection }) => collection === "chat" || collection === "character");
    if (ours || closed()) void refresh();
  });
  void refresh();
  onDestroy(() => {
    forget();
    pictures.close();
  });

  $effect(() => {
    for (const { picture, cast } of rows) {
      pictures.want([picture, ...cast.slice(0, FACES).map((one) => one.picture)]);
    }
  });
</script>

{#if rows.length > 0}
  <ul>
    {#each rows as { id, name, picture, played, cast } (id)}
      <li>
        <SceneCard
          title={name}
          line={whenPlayed(played, Date.now())}
          src={pictures.src(picture)}
          cast={cast.map((one) => ({
            name: one.name,
            src: pictures.src(one.picture),
            accent: one.accent ?? undefined,
          }))}
          href={address.play(id)}
        />
      </li>
    {/each}
  </ul>
{/if}
{#if unreadable > 0}
  <p>{unreadable === 1 ? "One story" : `${unreadable} stories`} could not be opened. Reloading the page may help.</p>
{/if}

<style>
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
