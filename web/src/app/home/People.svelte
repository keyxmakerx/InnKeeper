<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { openPiece } from "../../engine";
  import type { Piece } from "../../protocol/Piece";
  import Faces from "../../ui/Faces.svelte";
  import { readable } from "../characters/records";
  import type { Pictures } from "../chat/pictures.svelte";
  import type { Data } from "../data";
  import { address } from "../shell/address";
  import type { Row } from "./own-stories.svelte";

  type Props = { data: Data; stories: readonly Row[]; pictures: Pictures };
  let { data, stories, pictures }: Props = $props();

  const MOST = 12;

  let all = $state.raw<readonly Piece[]>([]);
  /** Those of the stories played last come first, then everybody else by name. */
  const people = $derived.by(() => {
    const recent = [...stories].sort((a, b) => b.played - a.played).flatMap(({ cast }) => cast);
    const order = new Map([...new Set(recent)].map((id, at) => [id, at]));
    const at = ({ id }: Piece) => order.get(id) ?? order.size;
    // Whoever was made for a story stands here only while that story does.
    return all.filter((one) => !one.for_story || order.has(one.id)).sort((a, b) => at(a) - at(b) || a.name.localeCompare(b.name));
  });
  const shown = $derived(people.slice(0, MOST));

  let asked = 0;
  function look() {
    const mine = ++asked;
    data.list("character").then(
      (found) => {
        if (mine === asked) all = readable(found, openPiece);
      },
      // It closed. Nobody may stay on the page.
      () => (all = []),
    );
  }
  const forget = untrack(() => data).subscribe((changes) => {
    if (data.problem === "closed" || changes.some(({ collection }) => collection === "character")) look();
  });
  look();
  onDestroy(() => {
    asked++;
    forget();
  });

  $effect(() => pictures.want(shown.map(({ picture }) => picture)));
</script>

{#if shown.length > 0}
  <section aria-labelledby="people">
    <div class="top">
      <h2 id="people">Your people</h2>
      {#if people.length > shown.length}<a href={address.collection}>All {people.length}</a>{/if}
    </div>
    <Faces
      label="Your people"
      items={shown.map(({ id, name, picture, accent }) => ({
        id,
        name: name || "No name",
        src: pictures.src(picture),
        accent: accent ?? undefined,
        href: address.change(id),
      }))}
    />
  </section>
{/if}

<style>
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
  .top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
  }
</style>
