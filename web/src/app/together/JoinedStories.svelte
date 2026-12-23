<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import SceneCard from "../../ui/SceneCard.svelte";
  import { Pictures } from "../chat/pictures.svelte";
  import { ApiError } from "../data";
  import { address } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import { togetherApi } from "./api";
  import { type Bookmark, bookmarks, type PlayerBook } from "./book";
  import { type Standing, standing } from "./join";

  let { data, vault }: Inside = $props();

  let rows = $state.raw<{ book: Bookmark<PlayerBook>; at?: Standing }[]>([]);
  const pictures = untrack(() => new Pictures(data));

  async function read() {
    const all = (await bookmarks(data)).filter((one): one is Bookmark<PlayerBook> => one.now.role === "player");
    rows = all.map((book) => ({ book }));
    pictures.want(all.map(({ now }) => now.persona.picture));
    if (all.length === 0) return;
    const server = togetherApi(vault);
    // One question to the server is enough for all of them.
    const list = server.list();
    const asked = { ...server, list: () => list };
    rows = await Promise.all(all.map(async (book) => ({ book, at: await standing(asked, book) })));
  }
  const refresh = () =>
    void read().catch((error: unknown) => {
      // Without a connection the list stands as it was last known here.
      if (!(error instanceof ApiError)) throw error;
      if (data.problem === "closed") rows = [];
    });
  refresh();
  const forget = untrack(() => data).subscribe((changes) => {
    if (data.problem === "closed") rows = [];
    else if (changes.some(({ id, collection }) => collection === "together" && !rows.some((row) => row.book.id === id))) refresh();
  });
  onDestroy(() => {
    forget();
    pictures.close();
  });

  function lineOf({ book: { now }, at }: (typeof rows)[number]): string {
    if (now.kept) return "Over. You kept a copy";
    if (at?.at === "in") return at.state === "ended" ? "Ended. You can keep a copy" : `With ${now.by}`;
    if (at?.at === "waiting" || (!at && now.state === "asking")) return `Waiting for ${now.by} to let you in`;
    return at ? "You are no longer in it" : `With ${now.by}`;
  }
  const hrefOf = ({ book, at }: (typeof rows)[number]) =>
    at?.at === "in" && at.state !== "ended" ? address.seat(book.id) : address.joined(book.id);
</script>

<!-- Stories of others that this person plays in. -->
{#if rows.length}
  <h2>With others</h2>
  <ul>
    {#each rows as row (row.book.id)}
      {const { name, persona } = $derived(row.book.now)}
      <li>
        <SceneCard
          title={name || "A story"}
          line={lineOf(row)}
          cast={[{ name: persona.name, src: pictures.src(persona.picture), accent: persona.accent ?? undefined }]}
          whole={false}
          href={hrefOf(row)}
        />
      </li>
    {/each}
  </ul>
{/if}

<style>
  h2 {
    margin: 0;
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr));
    gap: 18px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
