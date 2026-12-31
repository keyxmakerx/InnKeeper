<script lang="ts">
  import Button from "../../src/ui/Button.svelte";
  import Icon from "../../src/ui/Icon.svelte";
  import { unfold } from "../../src/ui/motion";
  import { readerNames, readers, type Reader } from "../../src/ui/readers";
  import Select from "../../src/ui/Select.svelte";
  import Switch from "../../src/ui/Switch.svelte";
  import TextField from "../../src/ui/TextField.svelte";
  import { voiceClass } from "../../src/ui/theme";
  import { toast } from "../../src/ui/toasts.svelte.ts";
  import Face from "./Face.svelte";
  import { all, type Bond, by, type One, suggested, type Tie, type Town } from "./town.svelte";
  type Props = { town: Town; id: string; onvisit: (id: string) => void; onkeeper: () => void; onpicture: () => void; onchanged: () => void };
  let { town, id, onvisit, onkeeper, onpicture, onchanged }: Props = $props();
  const me = $derived(by(id));
  const mine = $derived(town.of(id));
  const places = $derived(mine.filter(({ to }) => by(to).place));
  const people = $derived(mine.filter(({ to }) => !by(to).place && !by(to).thing));
  const things = $derived(mine.filter(({ to }) => by(to).thing));
  /** Others name them, but their own page says nothing. */
  const others = $derived(town.ties.filter((one) => one.to === id && !town.side(id, one.from) && !me.place && !me.thing));
  const sort = (one: One) => (one.place ? "place" : one.thing ? "thing" : "people");
  let open = $state<string>();
  let adding = $state<"people" | "place" | "thing">();
  const options = readers.map((value) => ({ value, label: readerNames[value] }));
  const left = $derived(all.filter((one) => one.id !== id && one.id !== "secret" && sort(one) === adding && !town.side(id, one.id)).toSorted((a, b) => Number(!!b.you) - Number(!!a.you)));
  function add(to: string) {
    town.put(id, to, { what: adding === "place" ? "lives here" : "", bond: adding === "place" ? "place" : adding === "thing" ? "thing" : "other" });
    [open, adding] = [to, undefined];
  }
  const bondOf = (what: string, old: Bond): Bond => [...suggested.people, ...suggested.place, ...suggested.thing].find((one) => one.what === what)?.bond ?? old;
  function done() {
    open = undefined;
    toast("Saved on both pages");
    onchanged();
  }
</script>

{#snippet row(one: Tie)}
  {const other = $derived(by(one.to))}
  {const back = $derived(town.side(one.to, id))}
  <li class={["row", voiceClass(other.accent), { open: open === one.to }]}>
    {#if town.hidden(one)}
      <div class="head"><span class="cloth"><Icon name="hide" size={20} /></span><span class="words"><b>A secret</b><span class="line">Keeper made it up. Look now, or find out in the story.</span></span><Button small onclick={() => town.look(one.id)}>Look</Button></div>
    {:else}
      <div class="head">
        <button type="button" class="go" aria-expanded={open === one.to} onclick={() => (open = open === one.to ? undefined : one.to)}>
          <Face one={other} />
          <span class="words"><b>{other.name}</b>{#if other.you}<span class="you">You</span>{/if}<span class="what">{one.what || "Say what they are"}</span>{#if one.reader !== "everyone"}<span class="who"><Icon name="lock" size={13} />{one.reader === "character" ? `Only ${me.short} and the narrator` : readerNames[one.reader]}</span>{/if}<span class="line">{one.line}</span></span>
          <Icon name={open === one.to ? "up" : "edit"} size={18} />
        </button>
      </div>
      {#if open === one.to}
        <div class="edit" transition:unfold>
          <div class="side">
            <h4>{other.place || other.thing ? me.short : `${other.short}, for ${me.short}`}</h4>
            <TextField label={other.place || other.thing ? "What it is to them" : `${other.short} is ${me.his}`} maxlength={60} bind:value={() => one.what, (what) => town.put(id, one.to, { what, bond: bondOf(what, one.bond) })} />
            {#if !one.what}<div class="chips">{#each suggested[sort(other)] as word (word.what)}<button type="button" onclick={() => { town.put(id, one.to, word); if (word.back) town.put(one.to, id, { what: word.back, bond: word.bond }); }}>{word.what}</button>{/each}</div>{/if}
            <TextField label="In one line" maxlength={200} bind:value={() => one.line, (line) => town.put(id, one.to, { line })} />
            <Select label="Who may know" {options} bind:value={() => one.reader, (reader) => town.put(id, one.to, { reader: reader as Reader })} />
          </div>
          {#if other.thing}<div class="side"><Switch label="Comes along when {me.short} is there" hint="Then its text is read whenever {me.short} is in the scene. Otherwise it waits until somebody speaks of it." bind:checked={() => !!one.along, (along) => town.put(id, one.to, { along })} /></div>{/if}
          {#if other.src}
            <div class="side other">
              <h4>The other way round</h4>
              <TextField label="{me.short} is {other.his}" maxlength={60} bind:value={() => back?.what ?? "", (what) => town.put(one.to, id, { what, bond: one.bond })} />
              <TextField label="In one line" maxlength={200} placeholder="Nothing here means that {other.short} doesn’t say so" bind:value={() => back?.line ?? "", (line) => town.put(one.to, id, { line, bond: one.bond })} />
            </div>
          {/if}
          <div class="do">
            <Button look="main" onclick={done}>Done</Button>
            {#if other.src}<Button onclick={() => { open = undefined; onvisit(one.to); }}>Open {other.short}’s page</Button>{/if}
            <Button onclick={() => { const [was, their] = [{ ...one }, back && { ...back }]; town.drop(id, one.to); town.drop(one.to, id); open = undefined; toast("Taken off both pages", () => { town.ties.push(was, ...(their ? [their] : [])); }); }}>Take off</Button>
          </div>
        </div>
      {/if}
    {/if}
  </li>
{/snippet}

<div class="all">
  <div class="top"><h2>Connections</h2>{#if mine.length}<Button small icon="branch" onclick={onpicture}>See the mind map</Button>{/if}</div>
  {#if !mine.length}<p class="none">Nothing here yet. Say who {me.short}’s people are, where {me.his === "her" ? "she lives" : "they live"} and what belongs to {me.him}, or let Keeper write it. This was “Goes with” before.</p>{/if}
  {#if places.length}<h3>Where</h3>
  <ul>{#each places as one (one.id)}{@render row(one)}{/each}</ul>{/if}
  {#if people.length || others.length}<h3>People</h3>
  <ul>{#each people as one (one.id)}{@render row(one)}{/each}
    {#each others as one (one.id)}
      {const from = $derived(by(one.from))}
      {#if !town.hidden(one)}
      <li class={["row", voiceClass(from.accent)]}><div class="head"><button type="button" class="go" onclick={() => onvisit(one.from)}><Face one={from} /><span class="words"><b>{from.name}</b><span class="line">{one.reader === "everyone" ? "" : "Secret. "}Only on {from.short}’s page: {me.short} is {from.his} {one.what}.</span></span><Icon name="next" size={18} /></button></div></li>
      {/if}
    {/each}
  </ul>{/if}
  {#if things.length}<h3>Things and lore</h3>
  <ul>{#each things as one (one.id)}{@render row(one)}{/each}</ul>{/if}
  {#if adding}
    <div class="add" transition:unfold>
      <h4>{adding === "place" ? "Which place?" : adding === "thing" ? "What?" : "Who?"}</h4>
      <div class="chips">{#each left as one (one.id)}<button type="button" onclick={() => add(one.id)}>{one.name}{one.you ? " (you)" : ""}</button>{/each}<button type="button" class="new" onclick={() => toast(adding === "place" ? "Here you would type a new place" : "Here you would type a name. It needs no page.")}>Somebody or something else…</button></div>
    </div>
  {/if}
  <div class="do">
    <Button look="main" icon="lamp" onclick={onkeeper}>{mine.length > 2 ? "Let Keeper look for more" : "Let Keeper fill it in"}</Button>
    <Button icon="add" aria-expanded={adding === "people"} onclick={() => (adding = adding === "people" ? undefined : "people")}>Person</Button>
    <Button icon="add" aria-expanded={adding === "place"} onclick={() => (adding = adding === "place" ? undefined : "place")}>Place</Button>
    <Button icon="add" aria-expanded={adding === "thing"} onclick={() => (adding = adding === "thing" ? undefined : "thing")}>Lore</Button>
  </div>
</div>

<style>
  .all { display: grid; grid-template-columns: minmax(0, 1fr); }
  .top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
  h3 { margin: 16px 0 2px; font: 700 15px/1.3 var(--ui); color: var(--mut); }
  h4 { margin: 0; font: 700 16px/1.3 var(--ui); }
  ul { margin: 0; padding: 0; list-style: none; }
  .row { border-bottom: 1px solid var(--line); border-image: var(--rule) 1; }
  .head { display: flex; align-items: center; gap: 12px; }
  .cloth { display: grid; flex: none; place-items: center; width: 40px; height: 44px; margin: 10px 0; border-radius: min(var(--r-face), 11px); background: repeating-linear-gradient(90deg, var(--soft) 0 7px, color-mix(in srgb, var(--soft) 82%, var(--ink)) 11px, var(--soft) 15px); }
  .go { display: flex; flex: 1; align-items: center; gap: 12px; min-width: 0; min-height: 62px; padding: 9px 4px 9px 0; color: inherit; text-align: left; }
  .go:hover b { text-decoration: underline; text-underline-offset: 3px; }
  .words { display: block; flex: 1; min-width: 0; line-height: 1.38; }
  .words b { margin-right: 8px; font: 700 18px/1.25 var(--head); }
  .what { color: var(--voice); font-weight: 600; }
  .who { display: inline-flex; align-items: center; gap: 4px; margin-left: 8px; color: var(--mut); font-size: 13px; }
  .line { display: block; font-size: 15px; }
  .edit { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr)); gap: 18px 26px; padding: 8px 0 20px; }
  .side { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: 12px; }
  .do { display: flex; flex-wrap: wrap; gap: 8px; grid-column: 1 / -1; }
  .all > .do { margin-top: 18px; }
  .add { display: grid; gap: 10px; padding-top: 16px; }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; }
  .chips button { min-height: 44px; padding: 0 14px; border-radius: var(--r); background: var(--soft); font: 600 15px var(--ui); }
  .chips button:hover { background: var(--panel); }
  .chips .new { background: none; text-decoration: underline; text-underline-offset: 3px; }
  .you { margin-right: 8px; padding: 1px 7px; border-radius: var(--r-tag); background: var(--soft); font-size: 13px; }
  .note { margin-top: 8px; color: var(--mut); font-size: 14px; }
  .none { padding: 12px 0; color: var(--mut); }
</style>
