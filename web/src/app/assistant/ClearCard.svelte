<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
  import Deleting from "../characters/Deleting.svelte";
  import Shown from "../characters/Shown.svelte";
  import type { Going } from "../characters/clearing";
  import type { Data } from "../data";
  import type { Clearing } from "./clearing.svelte";
  import type { Talk } from "./talk.svelte";

  type Props = { talk: Talk; data: Data; card: Clearing; onvisit: () => void };
  let { talk, data, card, onvisit }: Props = $props();

  const listed = new Intl.ListFormat("en", { type: "conjunction" });
  const uid = $props.id();
  /** What the window for stories and scenes is open for. */
  let going = $state.raw<readonly Going[]>();
  const many = $derived(card.going.length);
  const hasUsed = $derived(card.rows.some(({ uses }) => uses.length > 0));

  async function press() {
    if (!card.hasHomes) return card.remove();
    // The window looks through all of it once more and asks who goes along.
    if (await card.isAsShown().catch(() => false)) going = card.going.map(({ id, name, what }) => ({ id, name, what }));
  }
</script>

<section aria-labelledby="{uid}-title">
  {#if card.gone.length}
    <p role="status">Deleted: <Shown text={listed.format(card.gone)} />.</p>
  {/if}
  {#if card.kept.length}
    <Notice title="Not all of it could be deleted">
      <ul class="kept">
        {#each card.kept as { id, name, why } (id)}<li><b><Shown text={name || "No name"} /></b> <Shown text={why} /></li>{/each}
      </ul>
    </Notice>
  {/if}
  {#if card.isOver}
    {#if !card.gone.length && !card.kept.length}<p id="{uid}-title">Nothing was deleted.</p>{/if}
  {:else if card.rows.length}
    <h3 id="{uid}-title">Delete for good?</h3>
    <ul>
      {#each card.rows as row (row.id)}
        {const place = $derived(talk.placeOfId(row.id))}
        <li>
          <Switch
            look="box"
            label={row.name || "No name"}
            disabled={card.busy}
            bind:checked={() => card.ticked.has(row.id), (on) => card.tick(row.id, on)}
          />
          <div class="about">
            <p class="kind">{row.kind}, {row.size}.{#if place}{" "}<a href={place} onclick={onvisit}>Look at it</a>{/if}</p>
            {#if row.line}<p class="line"><Shown text={row.line} /></p>{/if}
            {#if row.uses.length}<p>Used by <Shown text={listed.format(row.uses)} />.</p>{/if}
            {#if row.loses}<p>{row.loses}</p>{/if}
            {#if card.changed.has(row.id)}<p class="changed" role="status">It was changed since. Look at it again.</p>{/if}
          </div>
        </li>
      {/each}
    </ul>
    <p class="why">
      {#if hasUsed}A story that uses one of them keeps a copy of its own. A scene does not, and loses it.{" "}{/if}This cannot be undone.
    </p>
    {#if card.hasFailed}<Notice look="problem">That did not work. Try again.</Notice>{/if}
    <div class="buttons">
      <Button small disabled={card.busy} onclick={() => card.close()}>Not now</Button>
      <Button small look="danger" busy={card.busy} disabled={talk.busy || !many} onclick={press}>
        {many === 0 ? "Delete" : many === 1 ? "Delete this one" : `Delete these ${many}`}
      </Button>
    </div>
  {/if}
</section>
{#if going}
  <Deleting
    {data}
    {going}
    ongone={(id) => card.went(id)}
    onclose={() => (going = undefined)}
    ondone={() => card.close()}
  />
{/if}

<style>
  section {
    display: grid;
    gap: 12px;
    padding: 14px;
    border: 1px solid var(--line);
    border-radius: 14px;
    overflow-wrap: anywhere;
  }
  ul {
    display: grid;
    gap: 14px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .kept {
    gap: 6px;
  }
  .about {
    padding-left: 34px;
    font-size: 14px;
    color: var(--mut);
  }
  .kind::first-letter {
    text-transform: uppercase;
  }
  .line {
    color: var(--ink);
  }
  .changed {
    color: var(--bad);
    font-weight: 600;
  }
  .why {
    font-size: 14px;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
</style>
