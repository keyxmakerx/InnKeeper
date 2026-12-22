<script lang="ts">
  import Button from "./Button.svelte";
  import Icon from "./Icon.svelte";
  import { count, type Garment, type LedgerLine, type LedgerPage, longestName, longestValue, mostLines, wornStates } from "./ledger";
  import LedgerRow from "./LedgerRow.svelte";
  import NumberField from "./NumberField.svelte";
  import Portrait from "./Portrait.svelte";
  import Segments from "./Segments.svelte";
  import Switch from "./Switch.svelte";
  import TextField from "./TextField.svelte";
  import { voiceClass } from "./theme";

  type Props = {
    page: LedgerPage;
    /** Corrected, locked or added by hand. */
    onchange: (line: LedgerLine) => void;
    onremove: (line: LedgerLine) => void;
    /** Lets the AI write a removed line again. */
    onallow: (name: string) => void;
  };

  let { page, onchange, onremove, onallow }: Props = $props();
  let open = $state<string>();
  let list = $state<HTMLElement>();
  let adding = $state("");
  const named = $derived(page.who.id === "you" ? "you" : page.who.name);
  const onlyThey = $derived(`Only ${named} and the narrator know`);
  // Nobody in the newest message could have seen what is written about somebody away.
  const unseen = $derived(page.seen ? { secret: true } : {});
  const states = wornStates.map((value) => ({ value: value as string, label: value[0]!.toUpperCase() + value.slice(1) }));
  const known = (state: string) => wornStates.some((one) => one === state);

  const toggle = (id: string) => (open = open === id ? undefined : id);
  const clean = (typed: string, most: number) => typed.replace(/\s+/g, " ").trim().slice(0, most);
  function piece(line: LedgerLine & { pieces: Garment[] }, id: string, part: Partial<Garment>) {
    onchange({ ...line, pieces: line.pieces.map((one) => (one.id === id ? { ...one, ...part, fresh: undefined } : one)) });
  }
  function start(id: string) {
    open = id;
    requestAnimationFrame(() => list?.querySelector<HTMLInputElement>(".in:not([hidden]) input")?.focus());
  }
  function add(event: SubmitEvent) {
    event.preventDefault();
    const name = clean(adding, longestName);
    if (!name) return;
    const id = crypto.randomUUID();
    onchange({ id, name, text: "", ...unseen });
    adding = "";
    start(id);
  }
  function addPiece(line: LedgerLine & { pieces: Garment[] }) {
    const id = crypto.randomUUID();
    onchange({ ...line, pieces: [...line.pieces, { id, name: "", state: "worn", ...unseen }] });
    start(id);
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
  <Switch
    label="Lock"
    hint="The AI leaves this line as it is."
    checked={line.locked ?? false}
    onchange={(event) => onchange({ ...line, locked: event.currentTarget.checked })}
  />
  {#if !line.fixed}
    <div><Button small icon="remove" onclick={() => onremove(line)}>Remove {line.name.toLowerCase()}</Button></div>
  {/if}
{/snippet}

<!-- One person's page. Every line can be corrected where it stands. -->
<article class={[voiceClass(page.who.accent ?? "gray"), { away: page.seen }]} aria-labelledby="ledger-name">
  <header>
    <Portrait name={page.who.name} src={page.who.src} accent={page.who.accent} />
    <div>
      <h3 id="ledger-name">{page.who.name}</h3>
      <p class="place"><Icon name="place" size={15} />{page.place}{#if page.seen}, last seen {page.seen}{/if}</p>
    </div>
  </header>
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
          <TextField
            label={line.name}
            value={line.text}
            maxlength={longestValue}
            onchange={(event) => onchange({ ...line, text: clean(event.currentTarget.value, longestValue), fresh: undefined, was: undefined })}
          />
        {:else if "now" in line}
          <p class="set">
            Now <NumberField label="{line.name} now" min={0} max={line.most} value={line.now} onchange={(now) => onchange({ ...line, now, fresh: undefined, was: undefined })} />
            of <NumberField label="Most {line.name.toLowerCase()}" max={9999} value={line.most} onchange={(most) => onchange({ ...line, most, now: Math.min(line.now, most) })} />
          </p>
        {/if}
        {@render care(line)}
      </LedgerRow>
      {#if "pieces" in line}
        {#each line.pieces as one (one.id)}
          <LedgerRow piece name={one.name || "New piece"} open={open === one.id} ontoggle={() => toggle(one.id)} fresh={one.fresh} secret={one.secret ? onlyThey : undefined}>
            {#snippet value()}<span class={["state", { plain: one.state === "worn", off: one.state === "off" }]}>{one.state}</span>{/snippet}
            <Segments label="How {one.name || "it"} is" options={states} value={one.state} onchange={(state) => piece(line, one.id, { state })} />
            <TextField
              label="Or in your own words"
              value={known(one.state) ? "" : one.state}
              placeholder="such as soaked, or half laced"
              maxlength={longestName}
              onchange={(event) => {
                const state = clean(event.currentTarget.value, longestName);
                if (state) piece(line, one.id, { state });
              }}
            />
            <TextField
              label="What it is"
              value={one.name}
              maxlength={longestName}
              onchange={(event) => piece(line, one.id, { name: clean(event.currentTarget.value, longestName) })}
            />
            {@render secrecy(one, (secret) => piece(line, one.id, { secret }))}
            <div>
              <Button small icon="remove" onclick={() => onchange({ ...line, pieces: line.pieces.filter(({ id }) => id !== one.id) })}>
                Remove {one.name.toLowerCase() || "this piece"}
              </Button>
            </div>
          </LedgerRow>
        {/each}
        <li class="more"><Button small icon="add" onclick={() => addPiece(line)}>Add a piece</Button></li>
      {/if}
    {/each}
  </ul>

  {#if page.lines.length < mostLines}
    <form onsubmit={add}>
      <TextField label="Add a line" bind:value={adding} placeholder="such as Carries" maxlength={longestName} />
      <Button type="submit">Add</Button>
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
    border-left: 3px solid var(--edge);
    background: var(--soft);
    color: var(--ink);
  }
  ul {
    border-top: 1px solid var(--line);
  }
  .count {
    color: var(--mut);
  }
  .state {
    display: inline-block;
    padding: 1px 9px;
    border: 1.5px solid var(--voice);
    border-radius: 3px;
    font-size: 15px;
    font-weight: 600;
  }
  .state.plain {
    padding-inline: 0;
    border-color: transparent;
    color: var(--mut);
    font-weight: 400;
  }
  .state.off {
    border-color: var(--edge);
    border-style: dashed;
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
    border-radius: 4px;
    background: var(--field);
  }
  .bar span {
    display: block;
    height: 100%;
    background: var(--voice);
    transition: width 0.4s;
  }
  .set {
    color: var(--ink);
  }
  .more {
    padding: 8px 0 10px 117px;
    border-bottom: 1px solid var(--line);
  }
  form {
    display: flex;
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
    .more {
      padding-left: 105px;
    }
    .removed button {
      min-height: 44px;
    }
  }
</style>
