<script lang="ts">
  import { homeOf } from "../../engine";
  import type { Reader } from "../../protocol/Reader";
  import type { Tie } from "../../protocol/Tie";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Fold from "../../ui/Fold.svelte";
  import Icon from "../../ui/Icon.svelte";
  import { readerNames } from "../../ui/readers";
  import Segments from "../../ui/Segments.svelte";
  import Select from "../../ui/Select.svelte";
  import { type Around, otherIn, otherOf } from "../characters/others.svelte";
  import { Beyond } from "../characters/beyond.svelte";
  import TieFace from "../characters/TieFace.svelte";
  import { LIVES_HERE, leadsTo } from "../characters/ties";
  import type { Data } from "../data";
  import { address } from "../shell/address";
  import { screens } from "../shell/screens";
  import type { Pictures } from "./pictures.svelte";
  import type { Story } from "./story.svelte";

  type Props = {
    data: Data;
    story: Story;
    pictures: Pictures;
    /** Who is in the scene, whoever is played among them. */
    here: readonly string[];
    open: boolean;
  };
  let { data, story, pictures, here, open = $bindable() }: Props = $props();

  const lore = $derived(story.books.flatMap(({ pieces }) => pieces));
  const pieces = $derived([...story.pieces.values(), ...lore]);
  const player = $derived(story.saved?.playing);
  const around = $derived<Around>({
    pieces,
    kinds: [],
    pictures: { get: (id) => pictures.src(id), want: (id) => pictures.want([id]) },
    yours: (story.saved?.personas ?? []).map(({ id }) => id),
    ...(player && { player }),
  });
  // svelte-ignore state_referenced_locally
  const beyond = new Beyond(data, () => pieces);
  const find = (id: string) => pieces.find((piece) => piece.id === id);

  let chosen = $state<string>();
  const people = $derived(here.flatMap((id) => story.pieces.get(id) ?? []));
  const piece = $derived(people.find(({ id }) => id === chosen) ?? people[0]);
  const one = $derived(piece && otherOf(piece, around));
  const options = $derived(people.map((each) => ({ value: each.id, label: otherOf(each, around).short })));

  // What only the narrator knows is for the mind map and the person's page, where it is covered.
  const isOpen = ({ reader }: Pick<Tie, "reader">) => reader !== "narrator";
  /** Where they live, as the narrator is told: the place on the map before what the page says. */
  const home = $derived.by(() => {
    const found = piece && homeOf(piece, story.saved?.map.homes ?? [], pieces);
    if (!found || !isOpen(found)) return undefined;
    // A place that is not in this story has only the name in the tie, which may be a surprise.
    if (found.place === null && piece?.ties?.some(({ to, name }) => to !== null && beyond.covers(to) && name.trim() === found.name)) return undefined;
    const page = found.place === null ? undefined : find(found.place);
    const other = page ? otherOf(page, around) : { name: found.name, accent: "gray" as const, sort: "place" as const };
    return { other, line: found.line, reader: found.reader };
  });
  const theirs = $derived.by(() => {
    if (!piece) return [];
    const own = (piece.ties ?? []).filter(isOpen).flatMap((tie) => {
      const to = leadsTo(tie, player);
      const other = otherIn(tie, around, find);
      return to === piece.id || (to !== undefined && beyond.covers(to)) || other.sort !== "people" ? [] : [{ key: tie.id, to, other, what: tie.what, line: tie.line, reader: tie.reader }];
    });
    // What only others say of them, for whoever has nothing on their own page yet.
    const said = new Set(own.map(({ to }) => to));
    const back = [...story.pieces.values()].flatMap((from) => {
      const tie = from.id === piece.id || said.has(from.id) ? undefined : from.ties?.find((tie) => tie.reader === "everyone" && leadsTo(tie, player) === piece.id);
      const other = otherOf(from, around);
      return tie ? [{ key: tie.id, to: from.id, other, what: tie.what && `for them: ${tie.what}`, line: tie.line, reader: tie.reader }] : [];
    });
    return [...own, ...back];
  });
  const isHere = ({ to }: { to: string | undefined }) => to !== undefined && here.includes(to);
  const present = $derived(theirs.filter(isHere));
  const away = $derived(theirs.filter((row) => !isHere(row)));
  $effect(() => {
    if (open) pictures.want([piece?.picture, ...theirs.map(({ to }) => to && find(to)?.picture)]);
  });
</script>

<!-- Or somebody thinks that whoever it is about knows it. -->
{#snippet who(reader: Reader)}
  {#if reader !== "everyone"}<span class="who"><Icon name="lock" size={13} />{readerNames[reader]}</span>{/if}
{/snippet}

{#snippet each(rows: typeof theirs)}
  <ul>
    {#each rows as { key, other, what, line, reader } (key)}
      <li>
        <TieFace one={other} />
        <p><b>{[other.name, what].filter(Boolean).join(", ")}</b>{@render who(reader)}{line}</p>
      </li>
    {/each}
  </ul>
{/snippet}

<!-- Who belongs to those in the scene, to look at while playing. No AI is asked. -->
<Dialog title="Who they are to each other" side bind:open>
  {#if piece && one}
    <!-- In a box of its own, or a low window squeezes it to nothing. -->
    <div>
      {#if people.length > 3}
        <Select label="Whose" {options} bind:value={() => piece.id, (id) => (chosen = id)} />
      {:else}
        <Segments label="Whose" {options} bind:value={() => piece.id, (id) => (chosen = id)} />
      {/if}
    </div>
    {#if one.line}<p class="mut">{one.line}</p>{/if}
    {#if home}
      <ul>
        <li>
          <TieFace one={home.other} />
          <p><b>{home.other.name}, {LIVES_HERE}</b>{@render who(home.reader)}{home.line}</p>
        </li>
      </ul>
    {/if}
    {#if present.length}<h3>Here now</h3>{@render each(present)}{/if}
    {#if away.length}<Fold title="Not here" count={away.length}>{@render each(away)}</Fold>{/if}
    {#if !home && !theirs.length}<p>Nobody has said yet who belongs to {one.short} or where they live. Their page has a place for it, under “Connections”.</p>{/if}
    <div class="do">
      {#if screens.mindmap}<Button look="main" icon="branch" href={address.mindmap(story.id, piece.id)} onclick={() => (open = false)}>See the mind map</Button>{/if}
      {#if screens.write}<Button href={address.write(story.id, piece.id)}>Open page</Button>{/if}
    </div>
  {/if}
</Dialog>

<style>
  ul {
    display: grid;
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    gap: 12px;
    font-size: 15px;
    line-height: 1.38;
    overflow-wrap: anywhere;
  }
  li b {
    display: block;
    font: 700 17px/1.25 var(--head);
  }
  .who {
    display: flex;
    align-items: center;
    gap: 4px;
    color: var(--mut);
    font-size: 13px;
  }
  h3 {
    font: 700 15px/1.3 var(--ui);
  }
  .mut {
    color: var(--mut);
    font-size: 15px;
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
</style>
