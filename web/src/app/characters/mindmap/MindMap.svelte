<script lang="ts">
  import { untrack } from "svelte";
  import { cubicInOut } from "svelte/easing";
  import { Tween } from "svelte/motion";
  import Button from "../../../ui/Button.svelte";
  import Empty from "../../../ui/Empty.svelte";
  import Icon from "../../../ui/Icon.svelte";
  import { still } from "../../../ui/motion";
  import { readerNames } from "../../../ui/readers";
  import SearchField from "../../../ui/SearchField.svelte";
  import Segments from "../../../ui/Segments.svelte";
  import { voiceClass } from "../../../ui/theme";
  import WayBack from "../../../ui/WayBack.svelte";
  import type { Around } from "../others.svelte";
  import TieFace from "../TieFace.svelte";
  import type { Bond } from "../ties";
  import { across, graphOf, type Line, linesOf, MOST_AROUND, type Node, RANK, saidBy } from "./graph";
  import { around as ring, everybody, type Spots, tallAround, tallFor } from "./layout";

  type Props = {
    around: Around;
    /** Who stands in the middle at first. */
    start?: string;
    /** What it is of, such as a story's name. Without one, it is around one person of many. */
    title?: string;
    back: { label: string; href: string };
    /** The page of somebody. */
    pageOf: (id: string) => string;
  };
  let { around, start, title, back, pageOf }: Props = $props();

  type View = "one" | "all" | "list";
  /** Everybody at once is only for a story or a scene, and never for all that a person has. */
  const MOST_AT_ONCE = 40;

  let looked = $state.raw<ReadonlySet<string>>(new Set());
  let chosen = $state<string>();
  let wanted = $state<View>();
  let picked = $state<string>();
  let query = $state("");
  let w = $state(0);
  let h = $state(0);

  const plain = $derived(graphOf(around, looked));
  const used = $derived([...plain.nodes.values()].toSorted((a, b) => linesOf(plain.lines, b.key).length - linesOf(plain.lines, a.key).length));
  /** Whoever was asked for, or else who has the most lines. */
  const middle = $derived([chosen, start].find((key) => key && (plain.nodes.has(key) || around.pieces.some(({ id }) => id === key))) ?? used[0]?.key);
  const view = $derived<View>(wanted === "all" && !title ? "one" : (wanted ?? (start || !title ? "one" : "all")));
  const graph = $derived(view === "one" ? graphOf(around, looked, middle) : plain);
  const own = $derived(middle === undefined ? [] : linesOf(graph.lines, middle));
  const near = $derived(own.map((line) => across(line, middle!)));
  const shownNear = $derived(near.length > MOST_AROUND ? near.slice(0, MOST_AROUND) : near);
  const more = $derived(view === "one" ? near.length - shownNear.length : Math.max(0, used.length - MOST_AT_ONCE));
  const inAll = $derived(used.slice(0, MOST_AT_ONCE).map(({ key }) => key));
  const node = (key: string | undefined): Node | undefined =>
    key === undefined ? undefined : (graph.nodes.get(key) ?? alone(key));
  /** Somebody to whom nobody belongs yet. */
  function alone(key: string): Node | undefined {
    const [one] = graphOf({ ...around, pieces: around.pieces.filter(({ id }) => id === key).map((piece) => ({ ...piece, ties: [], links: [] })) }, looked).nodes.values();
    const piece = around.pieces.find(({ id }) => id === key);
    return one ?? (piece && { key, id: key, name: piece.name, short: piece.name, line: piece.summary, sort: "people", accent: piece.accent ?? "gray", you: false, age: piece.age });
  }

  const tall = $derived(view === "all" ? tallFor(inAll.length, w, h) : tallAround(shownNear.length + (more ? 1 : 0), w, h));
  const spots = $derived.by((): Spots => {
    if (!w || !h || middle === undefined) return {};
    if (view === "all") return everybody(inAll, plain.lines.filter(({ a, b }) => inAll.includes(a) && inAll.includes(b)), w, tall);
    return ring(middle, more ? [...shownNear, "more"] : shownNear, w, tall);
  });
  // Those who are not in it now fade where they were, and new ones come from the middle.
  const moved = new Tween<Record<string, { x: number; y: number; on: number }>>({}, { easing: cubicInOut });
  $effect(() => {
    const now = spots;
    untrack(() => {
      const was = moved.target;
      const next: typeof was = {};
      for (const [key, one] of Object.entries(was)) if (one.on) next[key] = { ...one, on: 0 };
      for (const [key, { x, y }] of Object.entries(now)) next[key] = { x, y, on: 1 };
      const from = Object.fromEntries(Object.keys(next).map((key) => [key, moved.current[key] ?? { x: w / 2, y: h / 2, on: 0 }]));
      const isFirst = !Object.keys(was).length;
      void moved.set(from, { duration: 0 });
      void moved.set(next, { duration: isFirst || still() ? 0 : 520 });
    });
  });
  const drawn = $derived(
    Object.keys(moved.current)
      .flatMap((key) => (moved.current[key]!.on > 0.02 && key !== "more" ? (node(key) ?? []) : []))
      // The middle first, for the keyboard, and then around as they stand.
      .toSorted((a, b) => Number(b.key === middle) - Number(a.key === middle)),
  );
  const at = (key: string) => moved.current[key];
  $effect(() => {
    for (const key of [...Object.keys(spots), ...(view === "list" ? listed.map((one) => one.key) : [])]) {
      around.pictures.want(around.pieces.find(({ id }) => id === key)?.picture ?? null);
    }
  });

  const lineOf = (one: string, two: string) => graph.lines.find(({ a, b }) => (a === one && b === two) || (a === two && b === one));
  const eye = $derived(view === "one" ? middle : picked);
  /** What somebody is to whoever is looked at. */
  function wordFor(key: string): string | undefined {
    if (!eye || eye === key) return undefined;
    const line = lineOf(eye, key);
    if (!line || node(key)?.secret) return undefined;
    const [mine, theirs] = [saidBy(line, eye), saidBy(line, key)];
    if (mine?.what) return mine.what;
    if (!theirs?.what) return undefined;
    return node(eye)?.sort === "people" ? `for them: ${theirs.what}` : theirs.what;
  }
  const isLit = ({ a, b }: Line) =>
    !picked || (view === "all" ? a === picked || b === picked : [a, b].includes(picked) && [a, b].includes(middle!));

  function press(key: string) {
    if (view === "one") {
      if (key === middle) return void (picked = undefined);
      if (picked === key && !node(key)?.secret) return center(key);
    }
    picked = picked === key ? undefined : key;
  }
  function center(key: string) {
    [chosen, wanted, picked] = [key, "one", undefined];
  }
  function look(tie: string) {
    const said = around.pieces.flatMap(({ ties = [] }) => ties).find(({ id }) => id === tie);
    looked = new Set([...looked, tie]);
    picked = said?.to && graph.nodes.has(said.to) ? said.to : undefined;
  }

  const names: Record<Bond, string> = { family: "Family", love: "Love", friends: "Friends and work", trouble: "Trouble", place: "Places", thing: "Lore", other: "Other" };
  const inView = $derived(graph.lines.filter(({ a, b }) => spots[a] && spots[b]));
  const kinds = $derived(RANK.filter((bond) => inView.some((line) => line.bond === bond)));
  const them = $derived(node(picked ?? middle));

  // The list

  const MOST = 60;
  const found = $derived.by(() => {
    const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return used
      .filter(({ name }) => words.every((word) => name.toLocaleLowerCase().includes(word)))
      .toSorted((a, b) => Number(b.key === middle) - Number(a.key === middle));
  });
  const listed = $derived(found.slice(0, MOST));
  /** With their secrets, which are covered here too. */
  const linesIn = (key: string) => {
    const { nodes, lines } = graphOf(around, looked, key);
    return linesOf(lines, key).flatMap((line) => {
      const other = nodes.get(across(line, key));
      return other ? [{ line, other }] : [];
    });
  };
  const views = $derived([
    { value: "one" as const, label: node(middle)?.short ?? "One" },
    ...(title ? [{ value: "all" as const, label: "Everybody" }] : []),
    { value: "list" as const, label: "List" },
  ]);
</script>

{#snippet side(from: Node, to: Node, line: Line | undefined)}
  {const tie = $derived(saidBy(line, from.key))}
  {#if tie}
    <div class={["said", voiceClass(from.accent)]}>
      <span class="whose">{to.sort === "people" ? `What ${to.short} is to ${from.short}` : from.name}</span>
      <b>{tie.what || "No word yet"}</b>
      {#if tie.reader !== "everyone"}<span class="lock"><Icon name="lock" size={13} />{readerNames[tie.reader]}</span>{/if}
      {#if tie.line}<p>{tie.line}</p>{/if}
    </div>
  {/if}
{/snippet}

{#snippet card()}
  {#if view === "one" && picked && them && middle}
    {#if them.secret}
      <h2>A secret</h2>
      <p>Only the narrator knows it. Look now, or find out in the story.</p>
      <div class="do"><Button look="main" onclick={() => look(them.secret!)}>Look</Button></div>
    {:else}
      {const one = $derived(node(middle)!)}
      {const line = $derived(lineOf(middle, picked))}
      <h2>{them.name}</h2>
      {@render side(one, them, line)}
      {@render side(them, one, line)}
      {#if line && !line.ab && !line.ba}<p>They go together. Nobody has said how.</p>{/if}
      <div class="do">
        <Button look="main" onclick={() => center(them.key)}>{them.short} in the middle</Button>
        {#if them.id}<Button href={pageOf(them.id)}>Open page</Button>{/if}
      </div>
    {/if}
  {:else if view === "all" && !picked}
    <h2>Everybody in “{title}”</h2>
    <p>Press somebody to see only their lines.</p>
  {:else if them}
    <h2>{them.name}</h2>
    {#if them.line}<p>{them.line}</p>{/if}
    <div class="do">
      {#if view === "all"}<Button look="main" onclick={() => center(them.key)}>In the middle</Button>{/if}
      {#if them.id}<Button href={pageOf(them.id)}>Open page</Button>{/if}
    </div>
    {#if view === "one"}<p class="mut">{near.length ? "Press somebody around them to read the line." : "Nobody belongs to them yet. Open the page to say who does."}</p>{/if}
  {/if}
{/snippet}

<div class="mind">
  <h1 class="unseen">Mind map</h1>
  <div class="top">
    <WayBack {...back} />
    {#if middle !== undefined}
      <Segments label="What to show" options={views} bind:value={() => view, (to) => ([wanted, picked] = [to, undefined])} />
    {/if}
  </div>
  {#if middle === undefined}
    <Empty icon="branch" title="Nobody belongs to anybody yet">Open somebody’s page and say under “Connections” who their people are and where they live. All of it shows here.</Empty>
  {:else if view === "list"}
    <div class="list">
      {#if used.length > MOST_AROUND}<div class="wide"><SearchField label="Search by name" bind:value={query} /></div>{/if}
      {#if !found.length}<p class="wide mut" role="status">Nobody found.</p>{/if}
      {#each listed as one (one.key)}
        <section class={voiceClass(one.accent)}>
          <h2><button type="button" onclick={() => center(one.key)}><TieFace {one} />{one.name}</button></h2>
          <ul>
            {#each linesIn(one.key) as { line, other } (other.key)}
              {const mine = $derived(saidBy(line, one.key))}
              {const theirs = $derived(saidBy(line, other.key))}
              <li>
                {#if other.secret}
                  <b>A secret</b> Only the narrator knows it. <Button small onclick={() => look(other.secret!)}>Look</Button>
                {:else if mine}
                  <b>{[other.name, mine.what].filter(Boolean).join(", ")}.</b> {mine.line}
                {:else if theirs}
                  <b>{other.name}</b> says so: {theirs.what || "no word yet"}.{#if theirs.line}{" "}{theirs.line}{/if}
                {:else}
                  <b>{other.name}</b>
                {/if}
              </li>
            {/each}
          </ul>
        </section>
      {/each}
      {#if found.length > MOST}<p class="wide mut">{found.length - MOST} more. Search to find them.</p>{/if}
    </div>
  {:else}
    <div class={["stage", voiceClass(node(middle)?.accent ?? "gray")]} bind:clientWidth={w} bind:clientHeight={h}>
      <div class="field" style:height="{tall}px">
        <svg width={w} height={tall} aria-hidden="true">
          {#each graph.lines as line (`${line.a} ${line.b}`)}
            {const [p, q] = $derived([at(line.a), at(line.b)])}
            {const on = $derived(p && q ? Math.min(p.on, q.on) : 0)}
            {const direct = $derived(view === "all" || line.a === middle || line.b === middle)}
            {#if p && q && on > 0.02}
              <line class={[line.bond, { lit: picked && isLit(line), dim: !isLit(line) || !direct }]} style:opacity={on} x1={p.x} y1={p.y} x2={q.x} y2={q.y} />
            {/if}
          {/each}
        </svg>
        {#each drawn as one (one.key)}
          {const spot = $derived(at(one.key)!)}
          {const word = $derived(wordFor(one.key))}
          {const big = $derived(view === "one" && one.key === middle)}
          <button
            type="button"
            class={["node", voiceClass(one.accent), { big, on: picked === one.key, place: one.sort !== "people", faint: picked && view === "all" && picked !== one.key && !lineOf(picked, one.key) }]}
            style:left="{spot.x}px"
            style:top="{spot.y}px"
            style:opacity={spot.on}
            disabled={!spots[one.key]}
            aria-pressed={big ? undefined : picked === one.key}
            onclick={() => press(one.key)}
          >
            <span class="face" aria-hidden="true">
              {#if one.secret}<Icon name="hide" size={24} />
              {:else if one.src}<img src={one.src} alt="" />
              {:else if one.sort !== "people"}<Icon name={one.sort === "place" ? "house" : "book"} size={big ? 38 : 25} />
              {:else}{[...one.name][0]}{/if}
            </span>
            <span class="tag"><b>{one.short}</b>{#if word}<i>{word}</i>{/if}</span>
          </button>
        {/each}
        {#if more && spots.more}
          <button type="button" class="node" style:left="{spots.more.x}px" style:top="{spots.more.y}px" onclick={() => ([wanted, picked] = ["list", undefined])}>
            <span class="face" aria-hidden="true">+{more}</span><span class="tag"><b>{more} more</b></span>
          </button>
        {/if}
      </div>
    </div>
    <div class="foot">
      <ul class="key" aria-label="What the lines mean">
        {#each kinds as bond (bond)}
          <li><svg width="30" height="8" aria-hidden="true"><line class={bond} x1="1" y1="4" x2="29" y2="4" /></svg>{names[bond]}</li>
        {/each}
      </ul>
      {#if view === "all" && more}<p class="mut"><button type="button" class="link" onclick={() => (wanted = "list")}>{more} more are in the list</button></p>{/if}
      <div class="card" aria-live="polite">{@render card()}</div>
    </div>
  {/if}
</div>

<style>
  .mind {
    position: absolute;
    inset: 0;
    display: grid;
    grid-template-rows: auto minmax(420px, 1fr) auto;
    overflow-y: auto;
    grid-template-columns: minmax(0, 1fr);
  }
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0 14px;
    padding: 12px 16px 6px;
  }
  .stage {
    position: relative;
    min-height: 0;
    overflow: hidden auto;
    background: radial-gradient(ellipse at 50% 48%, var(--voice-soft), #0000 66%);
  }
  .field {
    position: relative;
    overflow: hidden;
  }
  svg {
    display: block;
  }
  .stage svg {
    position: absolute;
    inset: 0;
  }
  line {
    stroke: var(--own-line);
    stroke-width: 2.5;
    stroke-linecap: round;
    transition: stroke-width 0.2s, stroke-opacity 0.2s;
  }
  .family {
    --own-line: light-dark(oklch(0.52 0.12 75), oklch(0.82 0.12 80));
  }
  .love {
    --own-line: light-dark(oklch(0.52 0.17 5), oklch(0.76 0.14 5));
    stroke-width: 4.5;
    stroke-dasharray: 0.1 8;
  }
  .friends {
    --own-line: light-dark(oklch(0.48 0.1 215), oklch(0.8 0.1 210));
    stroke-dasharray: 11 7;
  }
  .trouble {
    --own-line: light-dark(oklch(0.5 0.18 30), oklch(0.72 0.17 30));
    stroke-dasharray: 14 5 1 5;
  }
  .place {
    --own-line: var(--mut);
  }
  line.place {
    stroke-width: 1.5;
  }
  .thing {
    --own-line: light-dark(oklch(0.48 0.12 305), oklch(0.78 0.11 305));
    stroke-dasharray: 2 6;
  }
  .other {
    --own-line: var(--mut);
    stroke-dasharray: 3 6;
  }
  line.dim {
    stroke-opacity: 0.22;
  }
  line.lit {
    stroke-width: 4.5;
  }
  .node {
    position: absolute;
    display: grid;
    justify-items: center;
    width: 92px;
    margin: -28px 0 0 -46px;
    color: var(--ink);
    transition: filter 0.2s;
  }
  .face {
    display: grid;
    place-items: center;
    overflow: hidden;
    width: 52px;
    height: 56px;
    border-radius: min(var(--r-face), 15px);
    background: var(--voice-deep);
    color: #fff;
    font: 700 22px/1 var(--head);
    box-shadow: 0 0 0 3px var(--bg);
  }
  .node.place .face {
    height: 46px;
    margin-top: 5px;
    border-radius: min(var(--r-face), 12px);
    background: var(--panel);
    color: var(--voice);
    box-shadow: 0 0 0 3px var(--bg), inset 0 0 0 1.5px var(--edge);
  }
  .face img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: 50% 15%;
  }
  .big {
    width: 120px;
    margin: -44px 0 0 -60px;
  }
  .big .face {
    width: 82px;
    height: 90px;
    border-radius: min(var(--r-face), 22px);
  }
  .node:hover .face,
  .on .face {
    box-shadow: 0 0 0 3px var(--bg), 0 0 0 5.5px var(--voice);
  }
  .faint {
    filter: grayscale(0.8) brightness(0.62);
  }
  .tag {
    display: grid;
    justify-items: center;
    margin-top: 4px;
    padding: 1px 4px 2px;
    border-radius: var(--r-tag);
    /* No line shows through the words. */
    background: var(--bg);
    line-height: 1.2;
  }
  .tag b,
  .tag i {
    max-width: 100%;
    overflow-wrap: anywhere;
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    text-align: center;
  }
  .tag b {
    font: 700 15px/1.2 var(--head);
  }
  .tag i {
    color: var(--voice);
    font: 600 13px/1.2 var(--ui);
  }
  .big .tag b {
    font-size: 19px;
  }
  .foot {
    padding: 4px 16px calc(14px + env(safe-area-inset-bottom));
  }
  .key {
    display: flex;
    line-height: 1.35;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0 14px;
    margin: 0 0 6px;
    padding: 0;
    color: var(--mut);
    font-size: 13px;
    list-style: none;
  }
  .key li {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .card {
    display: grid;
    align-content: start;
    gap: 8px;
    height: 232px;
    padding: 13px 16px;
    overflow-y: auto;
    border-radius: var(--r-big);
    background: var(--panel);
    box-shadow: var(--low);
    font-size: 15px;
    line-height: 1.4;
  }
  .card h2 {
    font-size: 21px;
  }
  .whose {
    display: block;
    color: var(--mut);
    font-size: 13px;
  }
  .wide {
    grid-column: 1 / -1;
  }
  .link {
    min-height: 44px;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .said b {
    color: var(--voice);
    font: 700 17px/1.25 var(--head);
  }
  .lock {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-left: 8px;
    color: var(--mut);
    font-size: 13px;
  }
  .mut {
    color: var(--mut);
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .do:empty {
    display: none;
  }
  .list {
    grid-row: 2 / 4;
    min-height: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(320px, 100%), 1fr));
    align-content: start;
    gap: 22px 34px;
    padding: 10px 16px 28px;
    overflow-y: auto;
  }
  .list h2 {
    font-size: 20px;
  }
  .list h2 button {
    display: flex;
    align-items: center;
    gap: 11px;
    min-height: 48px;
    font: inherit;
  }
  .list ul {
    margin: 6px 0 0;
    padding: 0;
    list-style: none;
  }
  .list li {
    padding: 7px 0;
    border-top: 1px solid var(--line);
    font-size: 15px;
    line-height: 1.4;
  }
  .list b {
    color: var(--voice);
  }
  @media (min-width: 900px) {
    .mind {
      grid-template-columns: minmax(0, 1fr) 320px;
      grid-template-rows: auto minmax(440px, 1fr);
    }
    .top {
      grid-column: 1 / -1;
      padding: 18px 28px 6px;
    }
    .foot {
      display: flex;
      flex-direction: column-reverse;
      justify-content: flex-end;
      gap: 16px;
      padding: 24px 28px 24px 8px;
    }
    .card {
      height: auto;
      min-height: 190px;
    }
    .key {
      display: grid;
      justify-content: start;
      font-size: 14px;
    }
    .list {
      grid-column: 1 / -1;
      padding-inline: 28px;
    }
    .node {
      width: 120px;
      margin: -35px 0 0 -60px;
    }
    .face {
      width: 64px;
      height: 70px;
    }
    .node.place .face {
      height: 56px;
    }
    .tag b {
      font-size: 16.5px;
    }
    .tag i {
      font-size: 14px;
    }
    .big {
      width: 160px;
      margin: -58px 0 0 -80px;
    }
    .big .face {
      width: 108px;
      height: 118px;
    }
  }
</style>
