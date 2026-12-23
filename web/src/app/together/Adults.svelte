<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { Piece } from "../../protocol/Piece";
  import AgesField from "../../ui/AgesField.svelte";
  import { grown } from "../../ui/library";
  import Segments from "../../ui/Segments.svelte";
  import { Pictures } from "../chat/pictures.svelte";
  import type { Data } from "../data";

  type Props = {
    data: Data;
    /** Everybody of the host's in the story, characters and personas, by the kind of their record. */
    people: readonly { collection: "character" | "persona"; piece: Piece }[];
    sexual: "yes" | "no" | "";
  };
  let { data, people, sexual = $bindable() }: Props = $props();

  const pictures = untrack(() => new Pictures(data));
  onDestroy(() => pictures.close());
  let typed = $state<Record<string, number | undefined>>({});
  const shown = $derived(
    people.map(({ piece: { id, name, picture, accent, age } }) => ({
      id,
      name: name || "No name",
      src: pictures.src(picture),
      accent: accent ?? undefined,
      age: id in typed ? typed[id] : (age ?? undefined),
    })),
  );
  $effect(() => {
    if (sexual === "yes") pictures.want(people.map(({ piece }) => piece.picture));
  });

  /** Whether the question is answered, and everybody is an adult if they have to be. */
  export const isReady = (): boolean => sexual === "no" || (sexual === "yes" && shown.every(({ age }) => grown(age)));

  /** Saves the ages that were typed, with the people themselves. */
  export async function saveAges(): Promise<void> {
    if (sexual !== "yes") return;
    for (const [at, { collection, piece }] of people.entries()) {
      const { age } = shown[at]!;
      if (age === (piece.age ?? undefined)) continue;
      const item = await data.get<Piece>(piece.id);
      if (item?.state !== "open") continue;
      await data.save({ id: piece.id, collection, parent: item.parent, content: { ...item.content, age: age ?? null } });
    }
  }
</script>

<h3>Is anything in this story sexual?</h3>
<p>They are told before they join, and then everyone in it has to be 18 or older.</p>
<Segments
  label="Is anything in this story sexual?"
  options={[{ value: "no", label: "No" }, { value: "yes", label: "Yes" }]}
  bind:value={sexual}
/>
{#if sexual === "yes"}
  <div class="ages">
    <AgesField label="How old everyone is" people={shown} onchange={(id, age) => (typed[id] = age)} />
  </div>
{/if}

<style>
  h3 {
    margin: 0;
    font: 700 19px/1.3 var(--head);
  }
  p {
    margin: 0 0 8px;
    color: var(--mut);
    font-size: 15px;
  }
  .ages {
    margin-top: 12px;
  }
</style>
