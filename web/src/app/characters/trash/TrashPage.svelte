<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import Button from "../../../ui/Button.svelte";
  import Dialog from "../../../ui/Dialog.svelte";
  import Empty from "../../../ui/Empty.svelte";
  import Icon from "../../../ui/Icon.svelte";
  import type { IconName } from "../../../ui/icons";
  import Notice from "../../../ui/Notice.svelte";
  import Portrait from "../../../ui/Portrait.svelte";
  import SearchField from "../../../ui/SearchField.svelte";
  import Segments from "../../../ui/Segments.svelte";
  import WayBack from "../../../ui/WayBack.svelte";
  import { address } from "../../shell/address";
  import type { Inside } from "../../shell/screens";
  import { Pictures } from "../pictures.svelte";
  import Shown from "../Shown.svelte";
  import { type Group, lastsFor, readTrash, type Shelf, type Thing } from "./groups";
  import Losing from "../Losing.svelte";
  import LosingActions from "../LosingActions.svelte";
  import { type Closed, StoriesClosed, whyNotRemoved } from "../removing";
  import { bookToo, bringBack, DAYS, deleteForGood } from "./throwing";

  let { data }: Inside = $props();
  const pictures = untrack(() => new Pictures(data));

  let shelf = $state.raw<Shelf>();
  let unread = $state(false);
  let show = $state<"all" | "scenes" | "stories" | "people" | "lore">("all");
  let query = $state("");
  let busy = $state(false);
  let problem = $state("");
  /** Names of what the person would find out by playing. */
  let uncovered = $state(false);
  /** What was just done. */
  let said = $state("");
  /** Deleting for good is asked once more. Without a group it is about everything. */
  let ending = $state.raw<{ group?: Group }>();
  /** Stories that may use some of it, do not open, and could keep no copy. */
  let closed = $state.raw<readonly Closed[]>([]);
  /** An entry of lore whose lorebook lies here too. */
  let both = $state.raw<{ thing: Thing; book: { id: string; name: string } }>();

  let gone = false;
  let again = false;
  let reading: Promise<void> | undefined;
  /** What another device had changed when this page last looked. */
  let changed = "";
  const changedNow = async () => [...(await data.changedLying())].sort().join();
  /** Changes come in bursts, and one look afterwards is enough. */
  function look(): Promise<void> {
    again = true;
    reading ??= (async () => {
      while (again && !gone) {
        again = false;
        try {
          const seen = await changedNow();
          const now = await readTrash(data);
          if (!gone) [shelf, unread, changed] = [now, false, seen];
        } catch {
          if (!gone && data.problem !== "closed") unread = true;
        }
      }
      reading = undefined;
    })();
    return reading;
  }
  const forget = untrack(() => data).subscribe((changes) => {
    if (changes.length) return void look();
    // After a sync. Nobody is told of a change to what is hidden, and this page shows it.
    void changedNow().then((now) => (now === changed ? undefined : look())).catch(() => undefined);
  });
  void look();
  onDestroy(() => {
    gone = true;
    forget();
    pictures.close();
  });

  const parts: { kind: Thing["kind"]; label: string; icon: IconName }[] = [
    { kind: "people", label: "People", icon: "people" },
    { kind: "lore", label: "Lore", icon: "book" },
    { kind: "map", label: "Map", icon: "map" },
    { kind: "stories", label: "Stories from it", icon: "stories" },
  ];
  const labels = { scene: "Scene", story: "Story", still: "Scene, still there", later: "Scene, deleted later", none: "" };
  const groups = $derived(shelf?.groups ?? []);
  const total = $derived(new Set(groups.flatMap(({ ids }) => ids)).size);
  const isCovered = (thing: Thing) => thing.covered && !uncovered;
  const covers = $derived(groups.some(({ things }) => things.some(({ covered }) => covered)));
  const nameOf = (thing: Thing) => (isCovered(thing) ? (thing.kind === "lore" ? "Hidden lore" : "Somebody hidden") : thing.name || "No name");
  const lineOf = (thing: Thing) => (isCovered(thing) ? "You find out by playing" : thing.line);

  const has = (text: string) => text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const shown = $derived(
    groups.flatMap((group) => {
      const byThing = show === "people" || show === "lore";
      if (!byThing && show !== "all" && group.what !== (show === "scenes" ? "scene" : "story") && !(show === "stories" && group.things.some(({ kind }) => kind === "stories"))) return [];
      const isTitle = has(group.title);
      const things = group.things.filter((one) => (!byThing || one.kind === show) && (isTitle || has(nameOf(one))));
      return things.length || (!byThing && isTitle) ? [{ ...group, things }] : [];
    }),
  );
  const whole = (group: Group) => groups.find(({ key }) => key === group.key) ?? group;
  const quoted = (name: string) => `“${name}”`;
  const listed = new Intl.ListFormat("en", { type: "conjunction" });

  async function run(what: () => Promise<string>) {
    if (busy) return;
    [busy, problem, said] = [true, "", ""];
    try {
      const done = await what();
      await look();
      said = done;
    } catch (error) {
      if (gone) return;
      problem = data.problem === "offline" ? "That needs a connection. Try again once there is one." : "That did not work. Try again.";
      throw error;
    } finally {
      busy = false;
    }
  }

  const backAll = (group: Group) =>
    run(async () => {
      const { ids, title, what } = whole(group);
      const back = await bringBack(data, ids);
      if (back.length < ids.length) return `${back.length} of ${ids.length} are back. The rest was already being deleted for good.`;
      if (what === "scene" || what === "story") return `${quoted(title)} is back${ids.length > 1 ? ", with everything that belongs to it" : ""}.`;
      const where = what === "still" ? ` in ${quoted(title)}` : "";
      return ids.length === 1 ? `It is back${where}.` : `All ${ids.length} are back${where}.`;
    }).catch(() => undefined);

  async function backOne(group: Group, thing: Thing) {
    const book = thing.kind === "lore" ? await bookToo(data, thing.id).catch(() => undefined) : undefined;
    if (book) return void (both = { thing, book: { id: book.id, name: (book.state === "open" && book.content.name) || "No name" } });
    await run(async () => {
      const name = nameOf(thing);
      if (!(await bringBack(data, thing.needs)).includes(thing.id)) return `${name} was already being deleted for good.`;
      if (thing.kind === "stories") return `${quoted(name)} is back${thing.needs.length > 1 ? ", with everybody in it" : ""}.`;
      return `${name} is back${group.what === "still" ? ` in ${quoted(group.title)}` : " in Yours"}.`;
    }).catch(() => undefined);
  }

  function backBoth() {
    const { thing, book } = both!;
    both = undefined;
    return run(async () => {
      await bringBack(data, [thing.id, book.id]);
      return `${nameOf(thing)} is back, with its lorebook ${quoted(book.name)}.`;
    }).catch(() => undefined);
  }

  async function end() {
    const { group } = ending!;
    await run(async () => {
      // Only those that the window names.
      const losing = closed.map(({ id }) => id);
      await deleteForGood(data, group ? whole(group).ends : [...new Set(groups.flatMap(({ ids }) => ids))], losing);
      ending = undefined;
      return group ? group.home ? `${quoted(group.title)} is deleted for good.` : "It is deleted for good." : "The trash can is empty.";
    }).catch((error: unknown) => {
      if (error instanceof StoriesClosed) [closed, problem] = [[...closed, ...error.stories], ""];
      else [ending, problem] = [undefined, data.problem === "offline" ? problem : whyNotRemoved(error)];
    });
  }
  /** Everything that a press deletes for good, by name. */
  const endingNames = $derived.by(() => {
    if (!ending?.group) return [];
    const { things, ends, home } = whole(ending.group);
    return things.filter((one) => one.kind === "map" ? home : ends.includes(one.id)).map(nameOf);
  });
  const staying = $derived(ending?.group ? whole(ending.group).ids.length - whole(ending.group).ends.length : 0);
</script>

<div class="page">
  <WayBack label="Yours" href={address.collection} />
  <div class="row">
    <h1>Trash can</h1>
    {#if groups.length}<Button small look="danger" disabled={busy} onclick={() => ([ending, closed] = [{}, []])}>Empty it now</Button>{/if}
  </div>
  <p class="hint">
    What you delete waits here for {DAYS} days, together with what belonged to it. After that it goes for good the next
    time you open InnKeeper. Until then it still takes up space, and Keeper and your stories can't see it.
  </p>
  {#if shelf?.unreadable}
    <Notice look="warning" title="Something does not open on this device">
      It could be a list of what you deleted. What is on it may show up in Yours again, and is missing here. Loading this
      page again may help.
    </Notice>
  {/if}
  {#if problem}<Notice look="problem">{problem}</Notice>{/if}
  <p class={{ said }} role="status"><Shown text={said} /></p>

  {#if groups.length}
    <div class="find">
      <Segments
        label="What to show"
        options={[
          { value: "all", label: `All (${total})` },
          { value: "scenes", label: "Scenes" },
          { value: "stories", label: "Stories" },
          { value: "people", label: "Characters" },
          { value: "lore", label: "Lore" },
        ]}
        bind:value={show}
      />
      <div class="search"><SearchField label="Search the trash can" bind:value={query} /></div>
      {#if covers}<Button small onclick={() => (uncovered = !uncovered)}>{uncovered ? "Hide surprises" : "Show surprises"}</Button>{/if}
    </div>
    {#each shown as group (group.key)}
      {const { ids } = $derived(whole(group))}
      {const lasts = $derived(lastsFor(group.at))}
      <div class="group" role="group" aria-labelledby="trash-{group.key} what-{group.key} when-{group.key}">
        <header>
          <div class="title">
            <h2 id="trash-{group.key}"><Shown text={group.title} /></h2>
            <span class="tag" id="what-{group.key}">{labels[group.what]}</span>
            {#if group.line}<p><Shown text={group.line} /></p>{/if}
            <p id="when-{group.key}" class={["left", { soon: lasts.soon }]}><Icon name="hourglass" size={15} />{lasts.line}</p>
            {#if group.changed}<p>Changed on another device after you deleted it</p>{/if}
          </div>
          <div class="acts">
            <Button small look="main" icon="undo" disabled={busy} aria-describedby="trash-{group.key}" onclick={() => backAll(group)}>
              {ids.length === 1 ? "Bring back" : `Bring back all ${ids.length}`}
            </Button>
            <Button small look="danger" disabled={busy} aria-describedby="trash-{group.key}" onclick={() => ([ending, closed] = [{ group }, []])}>Delete for good</Button>
          </div>
        </header>
        {#each parts as { kind, label, icon } (kind)}
          {const those = $derived(group.things.filter((one) => one.kind === kind))}
          {#if those.length}
            <h3><Icon name={icon} size={16} />{label}</h3>
            <ul>
              {#each those as thing (thing.id)}
                <li {@attach () => (isCovered(thing) ? undefined : pictures.want(thing.picture))}>
                  {#if kind === "people"}<Portrait name={nameOf(thing)} src={isCovered(thing) ? undefined : pictures.get(thing.picture)} size="small" />
                  {:else}<span class="sign"><Icon name={icon} size={20} /></span>{/if}
                  <div class="words">
                    <b><Shown text={nameOf(thing)} /></b>
                    {#if kind === "map"}<span>Comes back with the {group.what}</span>
                    {:else if lineOf(thing)}<span><Shown text={lineOf(thing)} /></span>{/if}
                    {#if thing.changed}<span>Changed on another device after you deleted it</span>{/if}
                    {#if thing.also.length}<span>Also belongs to <Shown text={listed.format(thing.also.map(quoted))} /></span>{/if}
                  </div>
                  {#if kind !== "map" && ids.length > 1}
                    <Button small disabled={busy} aria-label="Bring back {nameOf(thing)}" onclick={() => backOne(group, thing)}>Bring back</Button>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}
        {/each}
      </div>
    {:else}
      <Empty icon="search" title="Nothing like that is in here." />
    {/each}
  {:else if shelf}
    <Empty icon="remove" title="Nothing is in here." line="Whatever you delete waits here for {DAYS} days." />
  {:else if unread}
    <Notice look="problem">The trash can could not be looked through. Load this page again.</Notice>
  {:else}
    <p role="status">Looking what is in here…</p>
  {/if}
</div>

{#if ending}
  {const group = $derived(ending.group)}
  <Dialog
    title={!group ? "Empty the trash can?" : !group.home ? "Delete this for good?" : `Delete “${group.title}” for good?`}
    bind:open={() => true, (open) => open || busy || (ending = undefined)}
  >
    {#if !group}<p>{total === 1 ? "The one thing in it goes now." : `All ${total} things in it go now.`}</p>
    {:else if endingNames.length}
      <p>
        {group.home ? `The ${group.what} itself goes now, and with it` : "This goes now:"}
        <Shown text={listed.format(endingNames)} />.
      </p>
    {:else}<p>It goes now.</p>{/if}
    {#if staying}<p>{staying === 1 ? "One thing stays here" : `${staying} things stay here`}, because something else in the trash can needs {staying === 1 ? "it" : "them"}.</p>{/if}
    <p>This cannot be undone.</p>
    {#if closed.length}<Losing stories={closed} name="some of it" />{/if}
    {#snippet actions()}
      {#if closed.length}
        {#key closed}<LosingActions {busy} onkeep={() => (ending = undefined)} ondelete={end} />{/key}
      {:else}
        <Button disabled={busy} onclick={() => (ending = undefined)}>Back</Button>
        <Button look="danger" {busy} onclick={end}>{group ? "Delete for good" : "Empty it"}</Button>
      {/if}
    {/snippet}
  </Dialog>
{/if}
{#if both}
  <Dialog title="Bring back its lorebook too?" bind:open={() => true, (open) => open || (both = undefined)}>
    <p>
      <Shown text={nameOf(both.thing)} /> belongs to the lorebook <Shown text={quoted(both.book.name)} />, which is in the
      trash can as well. You only see it again together with that.
    </p>
    {#snippet actions()}
      <Button onclick={() => (both = undefined)}>Not now</Button>
      <Button look="main" onclick={backBoth}>Bring back both</Button>
    {/snippet}
  </Dialog>
{/if}

<style>
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    max-width: 1000px;
    margin: 0 auto;
  }
  .row,
  .find {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 12px;
  }
  .row {
    justify-content: space-between;
  }
  .hint {
    max-width: 68ch;
    color: var(--mut);
  }
  .said {
    padding: 10px 14px;
    border-radius: var(--r);
    background: var(--soft);
    overflow-wrap: anywhere;
  }
  .search {
    flex: 1 1 220px;
  }
  .group {
    padding: 16px;
    border-radius: var(--r);
    background: var(--panel);
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: start;
    justify-content: space-between;
    gap: 12px;
  }
  .title {
    flex: 1 1 260px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  h2 {
    display: inline;
    margin-right: 8px;
    font-size: 23px;
  }
  .tag,
  .title p {
    color: var(--mut);
    font-size: 14.5px;
  }
  .title p {
    margin-top: 3px;
  }
  .left {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .title .soon {
    color: var(--ink);
    font-weight: 600;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  h3 {
    display: flex;
    align-items: center;
    gap: 7px;
    margin: 18px 0 4px;
    color: var(--mut);
    font-size: 15px;
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr));
    gap: 0 22px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 62px;
    padding: 8px 0;
    border-top: 1px solid var(--line);
  }
  .sign {
    display: grid;
    flex: none;
    place-items: center;
    width: 40px;
    color: var(--mut);
  }
  .words {
    display: grid;
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .words span {
    color: var(--mut);
    font-size: 14px;
    line-height: 1.3;
  }
</style>
