<script lang="ts">
  import { tick } from "svelte";
  import Button from "../../../ui/Button.svelte";
  import Row from "../../../ui/Row.svelte";
  import { toast } from "../../../ui/toasts.svelte.ts";
  import type { Conflict, Data } from "../../data";
  import { address } from "../address";
  import type { Conflicts } from "./conflicts.svelte";
  import { lorebooks, type Lorebooks, namesFor } from "./lookup";
  import Lost from "./Lost.svelte";
  import One, { type Settled } from "./One.svelte";
  import { titleOf } from "./words";

  let { data, conflicts }: { data: Data; conflicts: Conflicts } = $props();

  let names = $state.raw(new Map<string, string>());
  let books = $state.raw<Lorebooks>([]);
  let open = $state<string>();
  let done = $state.raw<Settled>();
  let again = $state(false);
  let settledOne = $state(false);

  $effect(() => {
    const { list } = conflicts;
    let old = false;
    Promise.all([namesFor(data, list), lorebooks(data)]).then(
      (found) => {
        if (!old) [names, books] = found;
      },
      // It closed. The page goes with it.
      () => {},
    );
    return () => (old = true);
  });

  function title({ mine, theirs, common }: Conflict): string {
    const item = [mine, theirs, common].find((one) => one?.state === "open");
    const { collection } = item ?? mine ?? theirs ?? { collection: "settings" as const };
    return titleOf(collection, item?.state === "open" ? item.content : undefined);
  }

  async function finish(settled?: Settled) {
    done = settled;
    again = false;
    open = undefined;
    settledOne = true;
    if (!settled) toast("That is settled");
    conflicts.look();
    await tick();
    // The button that was pressed is gone, so the page is read from the top.
    const main = document.querySelector("main");
    main?.scrollTo(0, 0);
    main?.focus({ preventScroll: true });
  }

  const nameById = (id: string) => names.get(id);
  // What was just settled is still in the list until the next look.
  const list = $derived(
    conflicts.list.filter(({ id, versions }) => !(done?.conflict.id === id && done.conflict.versions === versions)),
  );

  /** What was written into a story that is gone. It goes together, however many
   * messages it was. */
  type Group = { id: string; first: Conflict; below: readonly Conflict[]; story?: Conflict };
  const storyOf = ({ mine, orphaned }: Conflict) =>
    orphaned && mine?.parent && mine.collection !== "lore" ? mine.parent : undefined;
  const rows = $derived.by(() => {
    const all = new Map<string, Group & { below: Conflict[] }>();
    // Writing in a story changes its own record too, which then waits as well.
    const gone = new Set(list.map(storyOf));
    const stories = new Map(list.flatMap((one) => (gone.has(one.id) ? [[one.id, one] as const] : [])));
    for (const conflict of list) {
      const { id } = conflict;
      if (stories.has(id)) continue;
      const lost = storyOf(conflict);
      const row = lost && all.get(lost);
      if (row) row.below.push(conflict);
      else if (lost) {
        const story = stories.get(lost);
        all.set(lost, { id: lost, first: conflict, below: [conflict], ...(story && { story }) });
      } else all.set(id, { id, first: conflict, below: [] });
    }
    return [...all.values()] as Group[];
  });
  const only = $derived(rows.length === 1 && !done ? rows[0] : undefined);
  const titleOfRow = ({ first, below }: Group) =>
    below.length > 1 ? `${below.length} entries of a deleted story` : title(first);
</script>

{#snippet choose({ first, below, story }: Group)}
  {#if below.length > 0}
    <Lost {data} lost={below} {story} ondone={finish} />
  {:else}
    <One {data} conflict={first} title={title(first)} names={nameById} {books} ondone={finish} />
  {/if}
{/snippet}

<div class="page">
  {#if done && again}
    <h1>{done.title}</h1>
    <One {data} conflict={done.conflict} title={done.title} names={nameById} {books} before={done} ondone={finish} />
  {:else}
    {#if done}
      <div class="end" role="status">
        <h1>{done.title} is whole again</h1>
        <p>All your devices will have the same from now on.</p>
        <div class="row">
          <Button look="main" href={address.start}>Back to your stories</Button>
          <Button onclick={() => (again = true)}>Look at it again</Button>
        </div>
      </div>
    {/if}
    {#if only}
      <h1>
        {only.below.length > 0
          ? "Written in a story that was deleted"
          : `${title(only.first)} was changed in two places`}
      </h1>
      {#key only.id}{@render choose(only)}{/key}
    {:else if rows.length > 0}
      {#if done}
        <h2>{rows.length === 1 ? "One more thing was" : `${rows.length} more things were`} changed in two places</h2>
      {:else}
        <h1>{rows.length} things were changed in two places</h1>
      {/if}
      {#each rows as row (row.id)}
        <Row
          icon="branch"
          title={titleOfRow(row)}
          line={row.first.mine && row.first.theirs && !row.first.orphaned
            ? "Changed here and on another device"
            : "Deleted in one place and changed in the other"}
          bind:open={() => open === row.id, (yes) => (open = yes ? row.id : undefined)}
        >
          {@render choose(row)}
        </Row>
      {/each}
    {:else if conflicts.ready && !done}
      <h1>{settledOne ? "That is settled" : "Nothing to choose"}</h1>
      <p>Everything on this device fits together with your other devices.</p>
      <div class="row"><Button look="main" href={address.start}>Your stories</Button></div>
    {/if}
  {/if}
</div>

<style>
  .page {
    max-width: 860px;
  }
  h1 {
    margin-bottom: 14px;
    overflow-wrap: anywhere;
  }
  h2 {
    margin: 34px 0 6px;
  }
  .end {
    max-width: 520px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 16px;
  }
</style>
