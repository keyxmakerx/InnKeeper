<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Deleting from "../characters/Deleting.svelte";
  import Shown from "../characters/Shown.svelte";
  import type { Going } from "../characters/clearing";
  import type { Data } from "../data";
  import type { Clearing } from "./clearing.svelte";
  import { NAME } from "./name";
  import type { Talk } from "./talk.svelte";

  type Props = { talk: Talk; data: Data; card: Clearing; onvisit: () => void };
  let { talk, data, card, onvisit }: Props = $props();

  /** As many names as leave the button in sight. The window has all of them. */
  const FIRST = 5;
  const listed = new Intl.ListFormat("en", { type: "conjunction" });
  const uid = $props.id();
  /** What the window is open for. */
  let going = $state.raw<readonly Going[]>();
  const many = $derived(card.rows.length);
  /** With what goes along. */
  const all = $derived(many + card.along.length);
  const shown = $derived(many > FIRST + 1 ? card.rows.slice(0, FIRST) : card.rows);
  const changed = $derived(card.rows.filter(({ id }) => card.changed.has(id)).map(({ name }) => `“${name || "No name"}”`));
  /** Two could be meant, so the window starts with neither. */
  const isUnsure = $derived(card.rows.some(({ unsure }) => unsure));
  const press = async () => void (going = await card.toLookThrough());
</script>

<section aria-labelledby="{uid}-title">
  {#if card.gone.length}
    <p role="status">{card.isForGood ? "Deleted for good" : "In the trash can now"}: <Shown text={listed.format([...card.gone, ...(card.goneAlong ? [`${card.goneAlong} that belonged to ${card.gone.length === 1 ? "it" : "them"}`] : [])])} />.</p>
  {/if}
  {#if card.isOver}
    {#if !card.gone.length}<p id="{uid}-title">Nothing was deleted.</p>{/if}
  {:else if many}
    <h3 id="{uid}-title">{isUnsure ? "Which of these do you mean?" : all === 1 ? "Delete this one?" : `Delete all ${all} of these?`}</h3>
    <ul>
      {#each shown as { id, name, kind, whom } (id)}
        {const place = $derived(talk.placeOfId(id))}
        <li>
          {#if place}<a href={place} onclick={onvisit}><Shown text={name || "No name"} /></a>{:else}<b><Shown text={name || "No name"} /></b>{/if}
          <span>{kind}{#if whom}{" "}<Shown text={whom} />{/if}</span>
        </li>
      {/each}
      {#if shown.length < many}<li><span>and {many - shown.length} more</span></li>{/if}
    </ul>
    {#if card.along.length}
      <p class="why">
        With what belongs to {many === 1 ? "it" : "them"}:
        <Shown text={listed.format([...card.along.slice(0, FIRST), ...(card.along.length > FIRST ? [`${card.along.length - FIRST} more`] : [])])} />.
      </p>
    {/if}
    {#if card.left}<p class="why">There are {card.left} more. Ask again once these are gone.</p>{/if}
    {#if card.isGroup}<p class="why">Surprises and stories with others are never on this list.</p>{/if}
    {#if card.careful}
      <Notice look="warning">{NAME} has read text by somebody else, which may have led to this list. Look closely.</Notice>
    {/if}
    {#if changed.length}
      <Notice look="warning"><Shown text={listed.format(changed)} /> changed since. Look at the list again.</Notice>
    {/if}
    {#if card.hasFailed}<Notice look="problem">That did not work. Try again.</Notice>{/if}
    <div class="buttons">
      <Button small disabled={card.busy} onclick={() => card.close()}>Not now</Button>
      <Button small look="danger" busy={card.busy} disabled={talk.busy} aria-haspopup="dialog" onclick={press}>
        {isUnsure ? "Look and choose" : all === 1 ? "Delete" : `Delete all ${all}`}
      </Button>
    </div>
    {#if isUnsure}<p class="why">Some could be mistaken for each other, so those are not ticked yet.</p>{/if}
    <p class="why">You look through {all === 1 ? "it" : "all of them"} first. Nothing goes before that.</p>
  {:else}
    <p id="{uid}-title" role="status">{card.isGroup && !card.gone.length ? "Nothing like that was found." : "None of them is there any more."}</p>
  {/if}
</section>
{#if going}
  <Deleting
    {data}
    {going}
    careful={card.careful}
    left={card.left}
    stays={card.stays}
    ongone={(id, forGood) => card.went(id, forGood)}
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
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  a {
    color: inherit;
    font-weight: 600;
    text-underline-offset: 3px;
  }
  span,
  .why {
    color: var(--mut);
    font-size: 14px;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
</style>
