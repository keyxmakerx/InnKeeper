<script lang="ts">
  import type { Piece } from "../../protocol/Piece";
  import type { Reader } from "../../protocol/Reader";
  import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
  import type { Tie } from "../../protocol/Tie";
  import Button from "../../ui/Button.svelte";
  import Icon from "../../ui/Icon.svelte";
  import { unfold } from "../../ui/motion";
  import { readerNames } from "../../ui/readers";
  import SearchField from "../../ui/SearchField.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { voiceClass } from "../../ui/theme";
  import UndoButton from "../../ui/UndoButton.svelte";
  import { NAME } from "../assistant/name";
  import { askKeeper } from "../assistant/opener.svelte";
  import type { Editing } from "./editing.svelte";
  import { type Around, type Other, otherIn, otherOf } from "./others.svelte";
  import { adjust, usageIn } from "./story/values";
  import { isWhoeverPlays, LIVES_HERE, leadsTo, newTie, sideOf, type Sort, TIE_LIMITS, WHOEVER_PLAYS, withTie, wordsFor } from "./ties";
  import TieFace from "./TieFace.svelte";

  type Props = {
    page: Editing;
    piece: Piece;
    around: Around;
    onvisit: (id: string) => void;
    /** Where the mind map is. */
    mindmap?: string;
  };
  let { page, piece, around, onvisit, mindmap }: Props = $props();

  const id = $derived(piece.id);
  const find = (one: string) => page.piece(one) ?? around.pieces.find((other) => other.id === one);
  const covers = (one: string | undefined) => one !== undefined && !!around.covers?.(one);
  const me = $derived(otherOf(piece, around));
  const ties = $derived(piece.ties ?? []);

  /** One other: what this piece says of them, or only that it goes with them. */
  type Row = { key: string; to: string | undefined; tie?: Tie; other: Other };
  const rows = $derived.by((): Row[] => {
    const known = new Set<string>();
    const tied = ties.map((tie): Row => {
      const to = leadsTo(tie, around.player);
      // The same row before and after its first word, or the box would lose the focus.
      const key = to !== undefined && !known.has(to) ? to : tie.id;
      if (to !== undefined) known.add(to);
      return { key, to, tie, other: otherIn(tie, around, find) };
    });
    const linked = piece.links.flatMap((to): Row[] => {
      const other = known.has(to) || to === id ? undefined : find(to);
      return other ? [{ key: to, to, other: otherOf(other, around) }] : [];
    });
    // Somebody who is covered on the page has no line here either.
    return [...tied, ...linked].filter(({ to }) => !covers(to));
  });
  /** On the page of a place, another place without a word is where a way leads. */
  const isWay = ({ tie, other }: Row) => !tie && me.sort === "place" && other.sort === "place";
  const ways = $derived(rows.filter(isWay));
  const groups = $derived(
    ([["Where", "place"], ["People", "people"], ["Things and lore", "thing"]] as const).map(([title, sort]) => ({
      title,
      sort,
      rows: rows.filter((row) => row.other.sort === sort && !isWay(row)),
    })),
  );
  /** Others name it, but its own page says nothing of them. */
  const others = $derived(
    around.pieces.flatMap((one) => {
      const from = page.piece(one.id) ?? one;
      const tie = from.id !== id && !covers(from.id) && !rows.some(({ to }) => to === from.id) ? sideOf(from, id, around.player) : undefined;
      // What only the narrator knows stands on the page that has it.
      return tie && tie.reader !== "narrator" ? [{ tie, from: otherOf(from, around) }] : [];
    }),
  );
  $effect(() => {
    for (const { to } of rows) around.pictures.want((to && find(to)?.picture) || null);
    for (const { from } of others) around.pictures.want(find(from.id!)?.picture ?? null);
  });

  /** What only the narrator knows is covered until the person looks, as events are. */
  let looked = $state.raw<readonly string[]>([]);
  const isSecret = (tie: Tie | undefined) => tie?.reader === "narrator" && !looked.includes(tie.id);
  const look = (tie: string) => (looked = [...looked, tie]);

  let open = $state<string>();
  let adding = $state<Sort>();
  let query = $state("");

  const at = (row: string) => `${id}/ties/${row}`;
  const lastHere = $derived(page.changedAt?.startsWith(`${id}/ties`) ? page.changedAt : "");
  const isFull = $derived(ties.length >= TIE_LIMITS.ties);

  /** Changes this side. A row that was only a link gets its tie with the first word. */
  function mine(row: Row, part: Partial<Tie>, typing = false) {
    const tie = { ...(row.tie ?? newTie(row.to!, row.other.name)), ...part };
    // Nothing that was just written here has to be uncovered.
    if (part.reader === "narrator") look(tie.id);
    page.editSeveral(at(tie.id), new Map([[id, { ties: withTie(ties, tie) }]]), typing);
  }

  /** Changes the other side. With no word left in it, it goes. */
  function theirs(row: Row, part: Partial<Tie>, typing = false) {
    const from = row.to === undefined ? undefined : page.piece(row.to);
    if (!from) return;
    const now = sideOf(from, id, around.player);
    const tie = { ...(now ?? newTie(id, piece.name)), ...part };
    const left = tie.what || tie.line ? withTie(from.ties, tie) : (from.ties ?? []).filter((one) => one.id !== tie.id);
    page.editSeveral(at(`${row.key}/back`), new Map([[from.id, { ties: left }]]), typing);
  }

  function pick(row: Row, word: { what: string; back?: string }) {
    mine(row, { what: word.what });
    const from = row.to === undefined ? undefined : page.piece(row.to);
    if (word.back && from && !sideOf(from, id, around.player)) theirs(row, { what: word.back });
  }

  async function show(row: Row) {
    if (open === row.key) return void (open = undefined);
    adding = undefined;
    if (row.to) await page.reach(row.to);
    open = row.key;
  }

  const choices = $derived.by(() => {
    if (!adding) return [];
    const taken = new Set([id, ...rows.map(({ to }) => to)]);
    const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const all = around.pieces.filter((one) => !taken.has(one.id) && !covers(one.id)).map((one) => otherOf(one, around));
    return all
      .filter((one) => one.sort === adding && words.every((word) => one.name.toLocaleLowerCase().includes(word)))
      .toSorted((one, two) => Number(two.you) - Number(one.you));
  });
  const MOST = 24;
  /** Outside of a story nobody knows yet who will be played. */
  const canBeWhoever = $derived(
    adding === "people" && !query.trim() && around.player === undefined && !me.you && !ties.some(isWhoeverPlays),
  );

  async function add(to: string | null, name: string) {
    const sort = adding;
    // The first one found is where they live, which most of all is asked for.
    const what = sort === "place" && me.sort === "people" ? LIVES_HERE : "";
    const tie = newTie(to, name, { what: to === null && sort === "place" ? LIVES_HERE : what });
    if (to) await page.reach(to);
    const isWay = to && me.sort === "place" && sort === "place";
    const linked = to && sort !== "people" && !piece.links.includes(to) ? { links: [...piece.links, to] } : {};
    page.editSeveral(at("new"), new Map([[id, isWay ? linked : { ...linked, ties: withTie(ties, tie) }]]));
    [adding, query, open] = [undefined, "", isWay ? undefined : (to ?? tie.id)];
  }

  /** Its text is read whenever this piece is in the scene. */
  const comesAlong = (to: string) => {
    const lore = page.piece(to);
    return !!lore && piece.links.includes(to) && (page.story ? usageIn(page.story, lore) : lore.usage).when_linked;
  };
  function bringAlong(to: string, along: boolean) {
    const lore = page.piece(to);
    if (!lore) return;
    const others = piece.links.filter((one) => one !== to);
    const parts = new Map<string, Partial<Piece>>([[id, { links: along ? [...others, to] : others }]]);
    let front: Partial<SavedRoleplay> = {};
    if (along && !(page.story ? usageIn(page.story, lore) : lore.usage).when_linked) {
      if (page.story) front = adjust(page.story, to, { usage: { ...usageIn(page.story, lore), when_linked: true } });
      else parts.set(to, { usage: { ...lore.usage, when_linked: true } });
    }
    page.editSeveral(at(`${to}/along`), parts, false, front);
  }

  /** As many are told in one reply at most, those here before the others. */
  const TOLD = 8;
  const first = (tie: Tie) => page.editSeveral(at("first"), new Map([[id, { ties: [tie, ...ties.filter((one) => one.id !== tie.id)] }]]));

  function takeOff({ to, tie }: Row) {
    const parts = new Map<string, Partial<Piece>>([
      [id, { links: piece.links.filter((one) => one !== to), ties: ties.filter((one) => one.id !== tie?.id) }],
    ]);
    const from = to === undefined ? undefined : page.piece(to);
    const back = from && sideOf(from, id, around.player);
    if (from && back) parts.set(from.id, { ties: from.ties!.filter((one) => one.id !== back.id) });
    open = undefined;
    page.editSeveral(at("off"), parts);
  }

  /** Stands in Keeper's box, where the person can change it before anything is sent. */
  const wish = $derived(`Fill in the connections of ${me.name}: family, friends and a home that fit what is written there.`);

  const readers = $derived<readonly Reader[]>(
    me.sort === "people" ? ["everyone", "character", "narrator", "nobody"] : ["everyone", "narrator", "nobody"],
  );
  const options = $derived(readers.map((value) => ({ value, label: readerNames[value] })));
  const buttons = $derived([["people", "Person"], ["place", me.sort === "place" ? "Way to a place" : "Place"], ["thing", "Lore"]] as const);
</script>

{#snippet each(row: Row)}
  {const { tie, other } = $derived(row)}
  {const isOpen = $derived(open === row.key)}
  <li class={voiceClass(other.accent)}>
    {#if isSecret(tie)}
      <div class="head">
        <span class="cloth"><Icon name="hide" size={20} /></span>
        <span class="words"><b>A secret</b><span class="line">Only the narrator knows it. Look now, or find out in the story.</span></span>
        <Button small onclick={() => look(tie!.id)}>Look</Button>
      </div>
    {:else}
      <button type="button" class="go" aria-expanded={isOpen} onclick={() => show(row)}>
        <TieFace one={other} />
        <span class="words">
          <b>{other.name}</b>{" "}{#if other.you && other.id}<span class="you">You</span>{/if}
          <span class="what">{tie?.what || (other.sort === "people" ? "Say what they are" : "Say what it is")}</span>
          {#if tie && tie.reader !== "everyone"}<span class="who"><Icon name="lock" size={13} />{readerNames[tie.reader]}</span>{/if}
          {#if tie?.line}<span class="line">{tie.line}</span>{/if}
        </span>
        <Icon name={isOpen ? "up" : "edit"} size={18} />
      </button>
      {#if isOpen}{@render edit(row)}{/if}
    {/if}
  </li>
{/snippet}

{#snippet edit(row: Row)}
  {const { tie, other, to } = $derived(row)}
  {const from = $derived(to === undefined ? undefined : page.piece(to))}
  {const back = $derived(sideOf(from, id, around.player))}
  <div class="edit" transition:unfold>
    <div class="side">
      <TextField
        label={other.sort === "people" ? `What ${other.short} is to ${me.short}` : `What it is to ${me.short}`}
        maxlength={TIE_LIMITS.what}
        bind:value={() => tie?.what ?? "", (what) => mine(row, { what }, true)}
      />
      {#if !tie?.what}
        <div class="chips">
          {#each wordsFor(other.sort, [piece, other]) as word (word.what)}
            <button type="button" onclick={() => pick(row, word)}>{word.what}</button>
          {/each}
        </div>
      {/if}
      <TextField
        label="In one line"
        maxlength={TIE_LIMITS.line}
        hint={tie?.line ? undefined : `With names, so that nobody mixes them up, such as “${other.sort === "people" ? `${other.short} owes ${me.short} a favour` : `${me.short} grew up with it`}.”`}
        bind:value={() => tie?.line ?? "", (line) => mine(row, { line }, true)} />
      <Select label="Who may know" {options} bind:value={() => tie?.reader ?? "everyone", (reader) => mine(row, { reader: reader as Reader })} />
    </div>
    {#if from && other.sort === "thing"}
      <div class="side">
        <Switch
          label="Comes along when {me.short} is there"
          hint="Then its text is read whenever {me.short} is in the scene. Otherwise it waits until somebody speaks of it."
          bind:checked={() => comesAlong(from.id), (along) => bringAlong(from.id, along)}
        />
      </div>
    {:else if from && other.sort === "people" && me.sort === "people"}
      <div class="side">
        {#if isSecret(back)}
          <p class="mut">What {other.short} says of {me.short} is a secret.</p>
          <div><Button small onclick={() => look(back!.id)}>Look</Button></div>
        {:else}
          <TextField
            label="What {me.short} is to {other.short}"
            maxlength={TIE_LIMITS.what}
            bind:value={() => back?.what ?? "", (what) => theirs(row, { what }, true)}
          />
          <TextField
            label="In one line, for {other.short}"
            maxlength={TIE_LIMITS.line}
            hint={back ? undefined : `With nothing here, ${other.short} does not know of it.`}
            bind:value={() => back?.line ?? "", (line) => theirs(row, { line }, true)}
          />
          {#if back}
            <Select
              label="Who may know that"
              options={["everyone", "character", "narrator", "nobody"].map((value) => ({ value, label: readerNames[value as Reader] }))}
              bind:value={() => back.reader, (reader) => {
                if (reader === "narrator") look(back.id);
                theirs(row, { reader: reader as Reader });
              }}
            />
          {/if}
        {/if}
      </div>
    {/if}
    <div class="do">
      <Button look="main" onclick={() => (open = undefined)}>Done</Button>
      {#if from}<Button onclick={() => onvisit(from.id)}>Open {other.short}’s page</Button>{/if}
      {#if tie && ties.length > TOLD && ties[0] !== tie}<Button onclick={() => first(tie)}>Put first</Button>{/if}
      <Button onclick={() => takeOff(row)}>{back ? "Take off both pages" : "Take off"}</Button>
    </div>
  </div>
{/snippet}

<section class="ties" aria-labelledby="{id}-ties">
  <div class="top">
    <h3 id="{id}-ties">Connections</h3>
    <UndoButton at={lastHere} last={page.changedAt} what="the connections" onclick={() => page.undo()} />
    {#if mindmap && (rows.length || others.length)}<Button small icon="branch" href={mindmap}>Mind map</Button>{/if}
  </div>
  {#if !rows.length && !others.length}
    <p class="mut">
      {#if me.sort === "people"}Nothing here yet. Say who {me.short}’s people are, where {me.short} lives and what belongs to them. The narrator reads it.
      {:else}Nothing here yet. Say who or what belongs to it. The narrator reads it.{/if}
    </p>
  {/if}
  {#if me.you && rows.length}
    <p class="mut">Only the narrator is told what stands here. What somebody else knows of {me.short} stands on their page.</p>
  {/if}
  {#if rows.filter(({ tie }) => tie).length > TOLD}
    <p class="mut">A reply is told about {TOLD} of them at most: whoever is here, and then those that stand first.</p>
  {/if}
  {#each groups as group (group.sort)}
    {const from = $derived(group.sort === "people" ? others : [])}
    {#if group.rows.length || from.length}
      <h4>{group.title}</h4>
      <ul>
        {#each group.rows as row (row.key)}{@render each(row)}{/each}
        {#each from as { tie, from: other } (tie.id)}
          <li class={voiceClass(other.accent)}>
            <button type="button" class="go" onclick={() => onvisit(other.id!)}>
              <TieFace one={other} />
              <span class="words">
                <b>{other.name}</b>
                <span class="line">{tie.reader === "everyone" ? "" : "Secret. "}Only on {other.short}’s page: {me.sort === "people" ? `${me.short} is ` : ""}{tie.what || "no word yet"}. {tie.line}</span>
              </span>
              <Icon name="next" size={18} />
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  {/each}
  {#if ways.length}
    <h4>Ways lead to</h4>
    <ul>
      {#each ways as row (row.key)}
        <li class={voiceClass(row.other.accent)}>
          <div class="head">
            <TieFace one={row.other} />
            <span class="words"><b>{row.other.name}</b></span>
            <Button small onclick={() => onvisit(row.to!)}>Open</Button>
            <Button small aria-label="Take off the way to {row.other.name}" onclick={() => takeOff(row)}>Take off</Button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
  {#if adding}
    <div class="add" transition:unfold>
      <SearchField
        label={adding === "people" ? "Who? Search, or type a name" : adding === "place" ? "Which place? Search, or type a name" : "What? Search, or type a name"}
        maxlength={TIE_LIMITS.name}
        bind:value={query}
      />
      <div class="chips">
        {#if canBeWhoever}<button type="button" onclick={() => add(null, WHOEVER_PLAYS)}>You, whoever you play</button>{/if}
        {#each choices.slice(0, MOST) as one (one.id)}
          <button type="button" onclick={() => add(one.id!, one.name)}>{one.name}{one.you ? " (you)" : ""}</button>
        {/each}
        {#if query.trim() && !(me.sort === "place" && adding === "place")}
          <button type="button" class="new" onclick={() => add(null, query.trim())}>“{query.trim()}”, without a page</button>
        {/if}
      </div>
      {#if choices.length > MOST}<p class="mut">{choices.length - MOST} more. Type to narrow it.</p>
      {:else if !choices.length && !canBeWhoever && !query.trim()}<p class="mut">Nobody and nothing left to choose. Type a name.</p>{/if}
    </div>
  {/if}
  {#if isFull}
    <p class="mut">That is as many as fit: {TIE_LIMITS.ties}.</p>
  {:else}
    <div class="do">
      {#each buttons as [sort, label] (sort)}
        <Button
          small
          icon="add"
          aria-expanded={adding === sort}
          onclick={() => {
            [adding, query, open] = [adding === sort ? undefined : sort, "", undefined];
          }}>{label}</Button
        >
      {/each}
      {#if me.sort === "people"}
        <Button small onclick={() => askKeeper({ words: wish })}>Let {NAME} fill it in</Button>
      {/if}
    </div>
  {/if}
</section>

<style>
  .ties {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    margin-bottom: 26px;
  }
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
  }
  h3 {
    margin: 0 auto 0 0;
    font: 700 21px/1.25 var(--head);
  }
  h4 {
    margin: 14px 0 2px;
    color: var(--mut);
    font: 700 15px/1.3 var(--ui);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .head,
  .go {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 62px;
    padding: 9px 4px 9px 0;
    color: inherit;
    text-align: left;
  }
  .go:hover b {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .cloth {
    display: grid;
    flex: none;
    place-items: center;
    width: 40px;
    height: 44px;
    border-radius: min(var(--r-face), 11px);
    background: repeating-linear-gradient(90deg, var(--soft) 0 7px, color-mix(in srgb, var(--soft) 82%, var(--ink)) 11px, var(--soft) 15px);
  }
  .words {
    flex: 1;
    min-width: 0;
    line-height: 1.38;
    overflow-wrap: anywhere;
  }
  .words b {
    margin-right: 8px;
    font: 700 18px/1.25 var(--head);
  }
  .what {
    color: var(--voice);
    font-weight: 600;
  }
  .who {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-left: 8px;
    color: var(--mut);
    font-size: 13px;
  }
  .line {
    display: block;
    font-size: 15px;
  }
  .you {
    margin-right: 8px;
    padding: 1px 7px;
    border-radius: var(--r-tag);
    background: var(--soft);
    font-size: 13px;
  }
  .edit {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr));
    gap: 18px 26px;
    padding: 8px 0 20px;
  }
  .side,
  .add {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 12px;
  }
  .add {
    padding-top: 16px;
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    grid-column: 1 / -1;
    gap: 8px;
  }
  .ties > .do {
    margin-top: 14px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .chips button {
    min-height: 44px;
    max-width: 100%;
    padding: 0 14px;
    border-radius: var(--r);
    background: var(--soft);
    font: 600 15px var(--ui);
    overflow-wrap: anywhere;
  }
  .chips button:hover {
    background: var(--panel);
  }
  .chips .new {
    background: none;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .mut {
    margin: 6px 0 0;
    color: var(--mut);
    font-size: 14px;
  }
</style>
