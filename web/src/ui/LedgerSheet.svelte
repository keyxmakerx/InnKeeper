<script lang="ts">
  import Button from "./Button.svelte";
  import Icon from "./Icon.svelte";
  import { cleanWords, count, highestNumber, lineNames, type LedgerLine, type LedgerPage, longestName, longestValue, mostLines, type Outfit } from "./ledger";
  import LedgerRow from "./LedgerRow.svelte";
  import NumberField from "./NumberField.svelte";
  import Outfits from "./Outfits.svelte";
  import Portrait from "./Portrait.svelte";
  import Segments from "./Segments.svelte";
  import Suggest from "./Suggest.svelte";
  import type { Suggestion } from "./suggest";
  import Switch from "./Switch.svelte";
  import TextField from "./TextField.svelte";
  import { voiceClass } from "./theme";
  import WornPieces from "./WornPieces.svelte";

  type Props = {
    page: LedgerPage;
    /** Corrected, locked or added by hand. */
    onchange: (line: LedgerLine) => void;
    onremove: (line: LedgerLine) => void;
    /** Lets the AI write a removed line again. */
    onallow: (name: string) => void;
    /** Saves what they wear under a name, among `outfits` of the page. */
    onoutfit?: (outfit: Outfit) => void;
    /** Suggested for how they feel. */
    moods?: readonly Suggestion[];
    /** What a new story begins with, on the character's own page, which has the name and face already. */
    begins?: boolean;
  };

  let { page, onchange, onremove, onallow, onoutfit, moods = [], begins = false }: Props = $props();
  let open = $state<string>();
  let list = $state<HTMLElement>();
  let adding = $state("");
  let kind = $state<"words" | "number">("words");
  let now = $state(50);
  let most = $state(50);
  let dressing = $state(false);
  const named = $derived(page.who.id === "you" ? "you" : page.who.name);
  const onlyThey = $derived(`Only ${named} and the narrator know`);
  // Nobody in the newest message could have seen what is written about somebody away.
  const unseen = $derived(page.seen ? { secret: true } : {});
  /** Lines that wait there to be filled in take no room. */
  const isFull = $derived(page.lines.filter((line) => !(begins && line.fixed && "text" in line && !line.text)).length >= mostLines);
  const toggle = (id: string) => (open = open === id ? undefined : id);
  function start(id: string) {
    open = id;
    requestAnimationFrame(() => list?.querySelector<HTMLInputElement>(".in:not([hidden]) input")?.focus());
  }
  /** Its line is always secret, whatever it is called. */
  const isFeeling = (line: LedgerLine) => line.name.trim().toLowerCase() === lineNames.feeling.toLowerCase();
  function feel() {
    const id = crypto.randomUUID();
    onchange({ id, name: lineNames.feeling, text: "", secret: "always" });
    start(id);
  }
  function add(event: SubmitEvent) {
    event.preventDefault();
    const name = cleanWords(adding, longestName);
    if (!name) return;
    const id = crypto.randomUUID();
    onchange({ id, name, ...(kind === "number" ? { now, most } : { text: "" }), ...unseen });
    adding = "";
    if (kind === "words") start(id);
    [kind, now, most] = ["words", 50, 50];
  }
</script>

{#snippet secrecy(what: { secret?: boolean }, onsecret: (secret: boolean) => void)}
  <Switch
    label="Only {named} and the narrator know"
    checked={what.secret ?? false}
    onchange={(event) => onsecret(event.currentTarget.checked)}
  />
{/snippet}
{#snippet care(line: LedgerLine)}
  {#if !("pieces" in line) && line.secret !== "always"}{@render secrecy({ secret: line.secret }, (secret) => onchange({ ...line, secret }))}{/if}
  {#if !begins}
    <Switch
      label="Lock"
      hint="The AI leaves this line as it is."
      checked={line.locked ?? false}
      onchange={(event) => onchange({ ...line, locked: event.currentTarget.checked })}
    />
  {/if}
  {#if !line.fixed}
    <div><Button small icon="remove" onclick={() => onremove(line)}>Remove {line.name.toLowerCase()}</Button></div>
  {/if}
{/snippet}

<!-- One person's page. Every line can be corrected where it stands. -->
<article class={[voiceClass(page.who.accent ?? "gray"), { away: page.seen }]} aria-labelledby={begins ? undefined : "ledger-name"} aria-label={begins ? `How ${named} begins a story` : undefined}>
  {#if !begins}
  <header>
    <Portrait name={page.who.name} src={page.who.src} accent={page.who.accent} />
    <div>
      <h3 id="ledger-name">{page.who.name}</h3>
      <p class="place"><Icon name="place" size={15} />{page.place}{#if page.seen}, last seen {page.seen}{/if}</p>
    </div>
  </header>
  {/if}
  {#if page.seen}<p class="still">Not here now, so nothing on this page changes until they are back.</p>{/if}

  <ul bind:this={list}>
    {#each page.lines as line (line.id)}
      <LedgerRow
        name={line.name}
        open={open === line.id}
        ontoggle={() => toggle(line.id)}
        fresh={line.fresh}
        was={line.was}
        locked={line.locked}
        secret={line.secret ? onlyThey : undefined}
      >
        {#snippet value()}
          {#if "text" in line}{line.text || "Nothing yet"}
          {:else if "pieces" in line}<span class="count">{count(line.pieces)}</span>
          {:else}
            <span class="number">{line.now} of {line.most}</span>
            <span class="bar"><span style:width="{(line.now / line.most) * 100}%"></span></span>
          {/if}
        {/snippet}
        {#if "text" in line}
          <!-- By itself, so that what is being typed stays when only something else changes. -->
          {const saved = $derived(line.text)}
          {const write = (text: string) => onchange({ ...line, text: cleanWords(text, longestValue), fresh: undefined, was: undefined })}
          {#if isFeeling(line) && moods.length}
            <Suggest
              label={line.name}
              hint="Pick one, or use your own words. Where “Moods” is switched on in a story, it colours the next few replies and then wears off."
              placeholder="Type a mood"
              options={moods}
              maxlength={longestValue}
              value={saved}
              onpick={({ name }) => write(name)}
              onown={write}
            />
          {:else}
            <TextField
              label={line.name}
              value={saved}
              maxlength={longestValue}
              onchange={(event) => write(event.currentTarget.value)}
            />
          {/if}
        {:else if "now" in line}
          <p class="set">
            Now <NumberField label="{line.name} now" min={0} max={line.most} value={line.now} onchange={(now) => onchange({ ...line, now, fresh: undefined, was: undefined })} />
            of <NumberField label="Most {line.name.toLowerCase()}" max={highestNumber} value={line.most} onchange={(most) => onchange({ ...line, most, now: Math.min(line.now, most) })} />
          </p>
          {#if !line.secret}<p>Anyone who is there sees it.</p>{/if}
        {/if}
        {@render care(line)}
      </LedgerRow>
      {#if "pieces" in line}
        <WornPieces bind:open pieces={line.pieces} {onlyThey} unseen={!!page.seen} onchange={(pieces) => onchange({ ...line, pieces })}>
          {#snippet more()}
            {#if onoutfit && !page.seen}<Button small aria-expanded={dressing} onclick={() => (dressing = !dressing)}>Outfits</Button>{/if}
          {/snippet}
        </WornPieces>
        {#if dressing && onoutfit && !page.seen}
          <li><Outfits {named} outfits={page.outfits ?? []} worn={line.pieces} onsave={onoutfit} onwear={(pieces) => onchange({ ...line, fresh: undefined, pieces })} /></li>
        {/if}
      {/if}
    {/each}
  </ul>

  {#if moods.length && !isFull && !page.lines.some(isFeeling) && !page.removed?.includes(lineNames.feeling)}
    <div><Button small icon="add" onclick={feel}>Set a mood</Button></div>
  {/if}
  {#if !isFull}
    <form onsubmit={add}>
      <TextField label="Add a line" bind:value={adding} placeholder={kind === "number" ? "such as Health" : "such as Carries"} maxlength={longestName} />
      <Button type="submit">Add</Button>
      <div class="kind"><Segments label="What it holds" options={[{ value: "words", label: "Words" }, { value: "number", label: "A number" }]} bind:value={kind} /></div>
      {#if kind === "number"}
        <p class="set begin">
          Begins at <NumberField label="It begins at" min={0} max={most} value={now} onchange={(next) => (now = next)} />
          of <NumberField label="The most it can be" max={highestNumber} value={most} onchange={(next) => { if (now === most || now > next) now = next; most = next; }} />
        </p>
        <p class="begin">The AI says how much is lost or gained, and InnKeeper does the sum. Anyone who is there sees it, unless you make it secret.</p>
      {/if}
    </form>
  {:else}<p>This page is full. Remove a line to add another.</p>{/if}
  {#if page.removed?.length}
    <p class="removed">
      Removed, and not written again:
      {#each page.removed as name (name)}<button type="button" onclick={() => onallow(name)}>Allow {name.toLowerCase()} again</button>{/each}
    </p>
  {/if}
</article>

<style>
  article {
    display: grid;
    align-content: start;
    gap: 14px;
    min-width: 0;
  }
  header {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  h3 {
    color: var(--voice);
    font: 700 27px/1.1 var(--head);
  }
  p {
    color: var(--mut);
    font-size: 15px;
  }
  .place {
    display: flex;
    align-items: baseline;
    gap: 5px;
    margin-top: 3px;
  }
  .place :global(svg) {
    align-self: center;
  }
  .away :global(.arch) {
    filter: grayscale(0.8);
  }
  .still {
    padding: 8px 12px;
    border-radius: var(--r);
    background: var(--soft);
    color: var(--ink);
  }
  ul {
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .count {
    color: var(--mut);
  }
  .number {
    font-weight: 600;
  }
  .bar {
    display: block;
    height: 8px;
    margin: 5px 0 3px;
    overflow: hidden;
    border: 1px solid var(--edge);
    border-radius: var(--r-pill);
    background: var(--field);
  }
  .bar span {
    display: block;
    height: 100%;
    background: var(--voice);
    border-radius: var(--r-pill);
    transition: width 0.7s var(--ease);
  }
  .set {
    color: var(--ink);
  }
  .kind,
  .begin {
    flex-basis: 100%;
  }
  form {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 8px;
  }
  form > :global(:first-child) {
    flex: 1;
  }
  .removed button {
    margin-left: 6px;
    color: var(--acc);
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  @media (max-width: 640px) {
    .removed button {
      min-height: 44px;
    }
  }
</style>
