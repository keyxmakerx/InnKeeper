<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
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
  /** What the window is open for. */
  let going = $state.raw<readonly Going[]>();
  const many = $derived(card.rows.length);
  const hasUsed = $derived(card.rows.some(({ uses }) => uses.length > 0));
  const press = async () => void (going = await card.toLookThrough());
</script>

<section aria-labelledby="{uid}-title">
  {#if card.gone.length}
    <p role="status">Deleted: <Shown text={listed.format(card.gone)} />.</p>
  {/if}
  {#if card.isOver}
    {#if !card.gone.length}<p id="{uid}-title">Nothing was deleted.</p>{/if}
  {:else if card.rows.length}
    <h3 id="{uid}-title">Delete for good?</h3>
    <ul>
      {#each card.rows as row (row.id)}
        {const place = $derived(talk.placeOfId(row.id))}
        <li>
          <b><Shown text={row.name || "No name"} /></b>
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
      {#if hasUsed}A story that uses one of them keeps a copy of its own. A scene does not, and loses it.{" "}{/if}You look through all of it before anything goes, and can keep some.
    </p>
    {#if card.careful}
      <Notice look="warning">Keeper has read text by somebody else, which may have led to this list. Look closely.</Notice>
    {/if}
    {#if card.hasFailed}<Notice look="problem">That did not work. Try again.</Notice>{/if}
    <div class="buttons">
      <Button small disabled={card.busy} onclick={() => card.close()}>Not now</Button>
      <Button small look="danger" busy={card.busy} disabled={talk.busy} onclick={press}>
        {many === 1 ? "Delete this one" : `Delete these ${many}`}
      </Button>
    </div>
  {:else}
    <p id="{uid}-title" role="status">None of them is there any more.</p>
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
  .about {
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
