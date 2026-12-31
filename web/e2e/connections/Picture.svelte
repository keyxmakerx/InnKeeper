<script lang="ts">
  import { untrack } from "svelte";
  import { cubicInOut } from "svelte/easing";
  import { Tween } from "svelte/motion";
  import Button from "../../src/ui/Button.svelte";
  import Frame from "../../src/ui/Frame.svelte";
  import Icon from "../../src/ui/Icon.svelte";
  import { still } from "../../src/ui/motion";
  import Segments from "../../src/ui/Segments.svelte";
  import { voiceClass } from "../../src/ui/theme";
  import WayBack from "../../src/ui/WayBack.svelte";
  import Face from "./Face.svelte";
  import { around, everybody, type Spots } from "./layout";
  import { items } from "./nav";
  import { all, type Bond, by, type Tie, title, type Town } from "./town.svelte";
  type Props = { town: Town; start: string; view?: string; onback: () => void; onvisit: (id: string) => void; backTo: string };
  let { town, start, view: asked, onback, onvisit, backTo }: Props = $props();
  // svelte-ignore state_referenced_locally
  let middle = $state(start);
  // svelte-ignore state_referenced_locally
  let view = $state<"one" | "all" | "list">((asked as "all") ?? "one");
  let picked = $state<string>();
  let w = $state(0);
  let h = $state(0);

  const lines = $derived(town.linesFor(view === "one" ? middle : undefined));
  const touching = (id: string) => lines.filter(({ a, b }) => a === id || b === id);
  const across = (line: { a: string; b: string }, id: string) => (line.a === id ? line.b : line.a);
  const rank: Bond[] = ["place", "family", "love", "friends", "trouble", "thing", "other"];
  const near = $derived(touching(middle).toSorted((a, b) => rank.indexOf(a.bond) - rank.indexOf(b.bond)).map((line) => across(line, middle)));
  const used = $derived(all.filter(({ id }) => touching(id).length));
  const spots = $derived.by((): Spots => {
    if (!w || !h) return {};
    if (view === "all") return everybody(used.map(({ id }) => id), lines, w, h);
    return around(middle, near, w, h);
  });
  // Those who are not in it now go out to the side where they were, and come from the middle.
  const moved = new Tween<Record<string, { x: number; y: number; on: number }>>({}, { easing: cubicInOut });
  $effect(() => {
    const was = untrack(() => moved.target);
    const next = Object.fromEntries(all.map(({ id }) => {
      const spot = spots[id];
      return [id, spot ? { x: spot.x, y: spot.y, on: 1 } : { x: was[id]?.x ?? w / 2, y: was[id]?.y ?? h / 2, on: 0 }];
    }));
    untrack(() => void moved.set(next, { duration: Object.keys(was).length && !still() ? 520 : 0 }));
  });
  const shown = $derived(all.filter(({ id }) => (moved.current[id]?.on ?? 0) > 0.02));
  const inView = (id: string) => !!spots[id];

  const from = $derived(view === "all" ? undefined : middle);
  const wordFor = (id: string): string | undefined => {
    const eye = from ?? picked;
    if (!eye || eye === id) return undefined;
    if (id === "secret") return "covered";
    const [mine, theirs] = [town.side(eye, id), town.side(id, eye)];
    if (mine) return mine.what;
    return theirs ? (by(eye).place ? theirs.what : `sees ${by(eye).him} as ${theirs.what}`) : undefined;
  };
  const isLit = (a: string, b: string) => !picked || (view === "all" ? a === picked || b === picked : [a, b].includes(picked) && [a, b].includes(middle));
  function press(id: string) {
    if (view === "one") {
      if (id === middle) return (picked = undefined);
      if (picked === id) return center(id);
    }
    picked = picked === id ? undefined : id;
  }
  function center(id: string) {
    [middle, view, picked] = [id, "one", undefined];
  }
  const sides = $derived.by((): Tie[] => {
    if (!picked || view !== "one") return [];
    return [town.side(middle, picked), town.side(picked, middle)].filter((one) => !!one);
  });
  const secret = $derived(town.of(middle).find((one) => town.hidden(one)));
  const says = (one: Tie) => (by(one.to).place || by(one.to).thing ? `${by(one.from).short} ${one.what}` : /^(was|in|wants|owes|is|sees) /.test(one.what) ? `${by(one.to).short}, for ${by(one.from).short}: ${one.what}` : `${by(one.to).short} is ${by(one.from).short}’s ${one.what}`);
  const names: Record<Bond, string> = { family: "Family", love: "Love", friends: "Friends and work", trouble: "Trouble", place: "Places", thing: "Lore", other: "Other" };
  const kinds = $derived(rank.filter((bond) => lines.some((line) => line.bond === bond && !line.covered)));
  const them = $derived(by(picked ?? middle));
</script>

{#snippet card()}
  {#if view === "one" && picked}
    {#if picked === "secret"}
      <h2>Covered</h2>
      <p>Keeper made this up as a secret. Look now, or find out in the story.</p>
      <div class="do"><Button look="main" onclick={() => { if (secret) { picked = secret.to; town.look(secret.id); } }}>Look</Button></div>
    {:else}
      {#each sides as one (one.id)}
        <div class={["said", voiceClass(by(one.from).accent)]}><b>{says(one)}</b>{#if one.reader !== "everyone"}<span class="lock"><Icon name="lock" size={13} />Only {by(one.from).short} and the narrator</span>{/if}<p>{one.line}</p></div>
      {/each}
      <div class="do"><Button look="main" onclick={() => center(them.id)}>{them.short} in the middle</Button>{#if them.src}<Button onclick={() => onvisit(them.id)}>Open page</Button>{/if}</div>
    {/if}
  {:else if view === "all" && !picked}
    <h2>Everybody in “{title}”</h2>
    <p>Press somebody to see only their lines.</p>
  {:else}
    <h2>{them.name}</h2>
    <p>{them.line}</p>
    <div class="do">{#if view === "all"}<Button look="main" onclick={() => center(them.id)}>In the middle</Button>{/if}{#if them.src}<Button onclick={() => onvisit(them.id)}>Open page</Button>{/if}</div>
    {#if view === "one"}<p class="tip">Press somebody around {them.him ?? "it"} to read their line.</p>{/if}
  {/if}
{/snippet}

<Frame {items} current="yours" bare>
  <div class="page">
    <div class="top">
      <WayBack label={backTo} onclick={onback} />
      <Segments label="What to show" options={[{ value: "one", label: by(middle).short }, { value: "all", label: "Everybody" }, { value: "list", label: "List" }]} bind:value={view} onchange={() => (picked = undefined)} />
    </div>
    {#if view === "list"}
      <div class="list">
        {#each used as one (one.id)}
          <section class={voiceClass(one.accent)}>
            <h2><button type="button" onclick={() => center(one.id)}><Face {one} />{one.name}</button></h2>
            <ul>{#each town.linesFor(one.id).filter(({ a, b }) => a === one.id || b === one.id) as line (line.a + line.b)}{const id = $derived(across(line, one.id))}{const mine = $derived(town.side(one.id, id))}
              <li>{#if line.covered}<b>A secret</b> Covered until you look.{:else if mine}<b>{by(id).name}, {mine.what}.</b> {mine.line}{:else}<b>{by(id).name}</b> says so, not {one.short}: {town.side(id, one.id)?.what}.{/if}</li>
            {/each}</ul>
          </section>
        {/each}
      </div>
    {:else}
      <div class={["stage", voiceClass(by(middle).accent)]} bind:clientWidth={w} bind:clientHeight={h}>
        <svg width={w} height={h} aria-hidden="true">
          {#each lines as line (line.a + line.b)}
            {const [p, q] = $derived([moved.current[line.a], moved.current[line.b]])}
            {const direct = $derived(view === "all" || line.a === middle || line.b === middle)}
            {#if p && q && Math.min(p.on, q.on) > 0.02}
              <line class={[line.covered ? "other" : line.bond, { lit: picked && isLit(line.a, line.b), dim: !isLit(line.a, line.b) || !direct }]} style:opacity={Math.min(p.on, q.on)} x1={p.x} y1={p.y} x2={q.x} y2={q.y} />
            {/if}
          {/each}
        </svg>
        <!-- In the order of the drawing, the middle first, for the keyboard. -->
        {#each shown.toSorted((a, b) => (b.id === middle ? 1 : 0) - (a.id === middle ? 1 : 0)) as one (one.id)}
          {const at = $derived(moved.current[one.id]!)}
          {const word = $derived(wordFor(one.id))}
          {const big = $derived(view === "one" && one.id === middle)}
          <button type="button" class={["node", voiceClass(one.accent), { big, on: picked === one.id, place: one.place || one.thing, faint: picked && view === "all" && picked !== one.id && !word }]} style:left="{at.x}px" style:top="{at.y}px" style:opacity={at.on} disabled={!inView(one.id)} aria-pressed={big ? undefined : picked === one.id} onclick={() => press(one.id)} ondblclick={() => center(one.id)}>
            <span class="face">{#if word === "covered"}<Icon name="hide" size={24} />{:else if one.src}<img src={one.src} alt="" />{:else if one.place || one.thing}<Icon name={one.thing ? "book" : "house"} size={big ? 38 : 25} />{:else}{one.name[0]}{/if}</span>
            <span class="tag"><b>{word === "covered" ? "A secret" : one.you ? "You" : one.short}</b>{#if word && word !== "covered"}<i>{word}</i>{/if}</span>
          </button>
        {/each}
      </div>
      <div class="foot">
        <ul class="key" aria-label="What the lines mean">{#each kinds as bond (bond)}<li><svg width="30" height="8" aria-hidden="true"><line class={bond} x1="1" y1="4" x2="29" y2="4" /></svg>{names[bond]}</li>{/each}</ul>
        <div class="card" aria-live="polite">{@render card()}</div>
      </div>
    {/if}
  </div>
</Frame>

<style>
  .page { position: absolute; inset: 0; display: grid; grid-template-rows: auto minmax(420px, 1fr) auto; overflow-y: auto; grid-template-columns: minmax(0, 1fr); }
  .top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 14px; padding: 12px 16px 6px; }
  .stage { position: relative; min-height: 0; overflow: hidden; background: radial-gradient(ellipse at 50% 48%, var(--voice-soft), #0000 66%); }
  svg { display: block; }
  .stage svg { position: absolute; inset: 0; }
  line { stroke: var(--own-line); stroke-width: 2.5; stroke-linecap: round; transition: stroke-width 0.2s, stroke-opacity 0.2s; }
  .family { --own-line: light-dark(oklch(0.52 0.12 75), oklch(0.82 0.12 80)); }
  .love { --own-line: light-dark(oklch(0.52 0.17 5), oklch(0.76 0.14 5)); stroke-width: 4.5; stroke-dasharray: 0.1 8; }
  .friends { --own-line: light-dark(oklch(0.48 0.1 215), oklch(0.8 0.1 210)); stroke-dasharray: 11 7; }
  .trouble { --own-line: light-dark(oklch(0.5 0.18 30), oklch(0.72 0.17 30)); stroke-dasharray: 14 5 1 5; }
  .place { --own-line: var(--mut); }
  line.place { stroke-width: 1.5; }
  .thing { --own-line: light-dark(oklch(0.48 0.12 305), oklch(0.78 0.11 305)); stroke-dasharray: 2 6; }
  .other { --own-line: var(--mut); stroke-dasharray: 3 6; }
  line.dim { stroke-opacity: 0.22; }
  line.lit { stroke-width: 4.5; }
  .node { position: absolute; display: grid; justify-items: center; width: 92px; margin: -28px 0 0 -46px; color: var(--ink); transition: filter 0.2s; }
  .face { display: grid; place-items: center; overflow: hidden; width: 52px; height: 56px; border-radius: min(var(--r-face), 15px); background: var(--voice-deep); color: #fff; font: 700 22px/1 var(--head); box-shadow: 0 0 0 3px var(--bg); }
  .node.place .face { height: 46px; margin-top: 5px; border-radius: min(var(--r-face), 12px); background: var(--panel); color: var(--voice); box-shadow: 0 0 0 3px var(--bg), inset 0 0 0 1.5px var(--edge); }
  .face img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 15%; }
  .big { width: 120px; margin: -44px 0 0 -60px; }
  .big .face { width: 82px; height: 90px; border-radius: min(var(--r-face), 22px); }
  .node:hover .face, .on .face { box-shadow: 0 0 0 3px var(--bg), 0 0 0 5.5px var(--voice); }
  .faint { filter: grayscale(0.8) brightness(0.62); }
  .tag { display: grid; justify-items: center; margin-top: 4px; padding: 1px 7px 2px; border-radius: var(--r-tag); background: color-mix(in srgb, var(--bg) 86%, #0000); line-height: 1.2; }
  .tag b { font: 700 15px/1.2 var(--head); }
  .tag i { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; color: var(--voice); font: 600 13px/1.2 var(--ui); text-align: center; }
  .big .tag b { font-size: 19px; }
  .foot { padding: 4px 16px calc(14px + env(safe-area-inset-bottom)); }
  .key { display: flex; line-height: 1.35; flex-wrap: wrap; justify-content: center; gap: 0 14px; margin: 0 0 6px; padding: 0; color: var(--mut); font-size: 13px; list-style: none; }
  .key li { display: flex; align-items: center; gap: 6px; }
  .card { display: grid; align-content: start; gap: 8px; height: 188px; padding: 13px 16px; overflow-y: auto; border-radius: var(--r-big); background: var(--panel); box-shadow: var(--low); font-size: 15px; line-height: 1.4; }
  .card h2 { font-size: 21px; }
  .said b { color: var(--voice); font: 700 17px/1.25 var(--head); }
  .lock { display: inline-flex; align-items: center; gap: 4px; margin-left: 8px; color: var(--mut); font-size: 13px; }
  .tip { color: var(--mut); }
  .do { display: flex; flex-wrap: wrap; gap: 8px; }
  .do:empty { display: none; }
  .list { grid-row: 2 / 4; min-height: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(320px, 100%), 1fr)); align-content: start; gap: 22px 34px; padding: 10px 16px 28px; overflow-y: auto; }
  .list h2 { font-size: 20px; }
  .list h2 button { display: flex; align-items: center; gap: 11px; min-height: 48px; font: inherit; }
  .list ul { margin: 6px 0 0; padding: 0; list-style: none; }
  .list li { padding: 7px 0; border-top: 1px solid var(--line); font-size: 15px; line-height: 1.4; }
  .list b { color: var(--voice); }
  @media (min-width: 900px) {
    .page { grid-template-columns: minmax(0, 1fr) 320px; grid-template-rows: auto minmax(440px, 1fr); }
    .top { grid-column: 1 / -1; padding: 18px 28px 6px; }
    .foot { display: flex; flex-direction: column-reverse; justify-content: flex-end; gap: 16px; padding: 24px 28px 24px 8px; }
    .card { height: auto; min-height: 190px; }
    .key { display: grid; justify-content: start; font-size: 14px; }
    .list { grid-column: 1 / -1; padding-inline: 28px; }
    .node { width: 120px; margin: -35px 0 0 -60px; }
    .face { width: 64px; height: 70px; }
    .node.place .face { height: 56px; }
    .tag b { font-size: 16.5px; }
    .tag i { font-size: 14px; }
    .big { width: 160px; margin: -58px 0 0 -80px; }
    .big .face { width: 108px; height: 118px; }
  }
</style>
