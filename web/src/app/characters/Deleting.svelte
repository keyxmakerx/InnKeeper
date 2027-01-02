<script lang="ts">
  import { untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
  import type { Data } from "../data";
  import { address } from "../shell/address";
  import { type Along, clear, type Going, type Kept, type Line, planner, type Planner } from "./clearing";
  import { withCapital } from "./made";
  import { whichAreClosed } from "./removing";
  import { NAME } from "../assistant/name";
  import ForGood from "./trash/ForGood.svelte";
  import { NO_ROOM, NO_ROOM_NOW, NoRoom, throwAway } from "./trash/throwing";
  import Shown from "./Shown.svelte";

  type Props = {
    data: Data;
    /** What the person wants to delete. It stays the same while the window is open. */
    going: readonly Going[];
    /** Nothing was deleted, or the person has read what could not be. */
    onclose: () => void;
    /** With each that is gone. `forGood` if it does not lie in the trash can. */
    ongone?: (id: string, forGood: boolean) => void;
    /** All of it is gone, and the window closes. */
    ondone?: (forGood: boolean) => void;
    /** Text by somebody else may have led to this list. */
    careful?: boolean;
    /** How many more there are than one list holds. */
    left?: number;
    /** Ids of those that the person wants to keep, also if they belong to something that goes. */
    stays?: readonly string[];
  };
  let { data, going: given, careful = false, left = 0, stays = [], onclose, ongone, ondone }: Props = $props();
  // Whoever is gone leaves the list behind the window at once.
  const going = untrack(() => [...given]);

  let looked = $state.raw<Planner>();
  let unplanned = $state(false);
  /** Those that the person leaves out: some of what they chose, or of what goes along. */
  const spared = new SvelteSet<string>(untrack(() => [...stays, ...going.flatMap(({ id, apart, unsure }) => (apart || unsure || careful ? [id] : []))]));
  /** They are not what the person looked through, so they stay until they are ticked again. */
  const changed = new SvelteSet<string>();
  /** A story from a scene of theirs, or the scene of a story, that they want gone too. */
  const added = new SvelteSet<string>();
  const asked = new Set(going.map(({ id }) => id));
  const sections = $derived(looked?.sections ?? []);
  const chosen = $derived([
    ...going.filter(({ id }) => !spared.has(id)),
    ...sections.flatMap(({ lines }) => lines.filter((one) => one.as === "linked" && added.has(one.id))),
  ]);
  /** Whoever was left out of the list is not offered again as somebody who goes along. */
  const plan = $derived.by(() => {
    const found = looked?.plan(chosen);
    return found && { ...found, offered: found.along.filter(({ id }) => !asked.has(id)) };
  });
  let busy = $state(false);
  let failed = $state<string>();
  /** Not into the trash can. */
  let forGood = $state(false);
  let kept = $state.raw<readonly Kept[]>();

  untrack(() => planner(data, going)).then(
    (found) => (looked = found),
    () => (unplanned = true),
  );

  const one = untrack(() => (going.length === 1 && !careful && !going[0]!.apart && !going[0]!.unsure ? going[0] : undefined));
  const isUnsure = untrack(() => going.some(({ unsure }) => unsure));
  const has = (...what: Going["what"][]) => chosen.some((one) => what.includes(one.what));
  const stories = $derived(has("story"));
  const scenes = $derived(has("scene"));
  const homes = $derived(stories || scenes);
  const others = $derived(has("character", "lorebook", "lore"));
  /** They end for the others too, and nobody could bring that back. */
  const shared = $derived(chosen.filter(({ id }) => looked?.isShared(id)));

  /** A lorebook stays with somebody who stays. */
  const heldBy = ({ of }: Along) => plan?.along.find(({ id }) => of.includes(id) && spared.has(id));
  const goes = (one: Along) => !spared.has(one.id) && !heldBy(one);
  const along = $derived(plan?.offered.filter(goes) ?? []);

  const listed = new Intl.ListFormat("en", { type: "conjunction" });
  /** As many as one line names, where the list did not come from Keeper. */
  const NAMED = 5;
  const usedBy = (id: string) => {
    const named = looked?.usersOf(id, chosen) ?? [];
    // Keeper's card did not say who uses it, so the window does.
    // With few of them it always does: a number alone hides which ones lose somebody.
    if (named.length && (named.length <= NAMED || going.some((one) => one.id === id && one.more))) return `Used by ${listed.format(named)}, which ${named.length === 1 ? "stays" : "stay"}.`;
    const { stories, scenes } = plan?.uses.get(id) ?? { stories: 0, scenes: 0 };
    if (!stories && !scenes) return "In no story or scene";
    const told = [
      stories && (stories === 1 ? "one story" : `${stories} stories`),
      scenes && (scenes === 1 ? "one scene" : `${scenes} scenes`),
    ].filter(Boolean);
    const line = `${told.join(" and ")} ${stories + scenes === 1 ? "uses" : "use"} it`;
    return line.charAt(0).toUpperCase() + line.slice(1);
  };
  /** A scene has no versions of its own, so it loses what goes. */
  const scenesLose = $derived([...(plan?.uses.values() ?? [])].some(({ scenes }) => scenes > 0));
  const kinds = { story: "Story", scene: "Scene", character: "", lorebook: "Lorebook", lore: "Lore" };
  /** Who is in a scene, and whether another with its name stays. */
  const apartFrom = (id: string) => looked?.tellApart(id, chosen) ?? { whom: "", twins: "" };
  const about = ({ id, what, more }: Going) => {
    if (changed.has(id)) return "Changed since you looked, so it stays unless you tick it again";
    if (spared.has(id)) return more ? `Stays. ${more}` : "Stays";
    if (what === "story" || what === "scene") {
      const { whom, twins } = apartFrom(id);
      return [more ?? `${kinds[what]}${whom && ` ${whom}`}.`, twins].filter(Boolean).join(" ");
    }
    return [more ?? kinds[what], plan ? usedBy(id) : ""].filter(Boolean).join(more ? " " : ". ") || undefined;
  };
  const names = $derived(sections.flatMap(({ lines }) => lines.map(({ name }) => name.trim())));
  /** Says what it is and when it was made where another on the list has the same name, as a story and the one in it often do. */
  const told = ({ id, name, what }: Going, line: string | undefined) => {
    const kind = kinds[what] || "Character";
    const isTwin = names.indexOf(name.trim()) !== names.lastIndexOf(name.trim());
    if (!isTwin) return line;
    const made = looked?.whenMade(id);
    const its = line?.includes(kind) ? line : [kind, line].filter(Boolean).join(". ");
    return made ? `${its.replace(/\.?$/, ".")} ${withCapital(made)}.` : its;
  };
  const offered = $derived(new Map(plan?.offered.map((one) => [one.id, one])));
  const isGoing = (one: Line) => {
    const along = offered.get(one.id);
    if (one.as === "linked") return added.has(one.id);
    return one.as === "asked" ? !spared.has(one.id) : !!along && goes(along);
  };
  function add(id: string, on: boolean) {
    if (!on) return void added.delete(id);
    added.add(id);
    changed.delete(id);
  }
  /** Nobody adds a whole story by this: that has a box of its own. */
  function tickAll(lines: readonly Line[], on: boolean) {
    for (const { id, as } of lines) if (as !== "linked") leave(id, !on);
    if (!on) for (const { id } of lines) added.delete(id);
  }
  function leave(id: string, out: boolean) {
    if (out) return void spared.add(id);
    spared.delete(id);
    changed.delete(id);
  }
  /** Each of those that could be mistaken for another wants a tick of its own. */
  const unclear = new Set(untrack(() => going.flatMap(({ id, unsure }) => (unsure ? [id] : []))));
  /** After text by somebody else nothing starts ticked. This is one press for all of it. */
  function tickEverything() {
    for (const { lines, id } of sections) if (id !== "apart") tickAll(lines.filter((one) => !stays.includes(one.id) && !unclear.has(one.id)), true);
  }

  // Several go only after the person has come to the end of the list, as with terms.
  // One that fits in the window is at its end at once.
  let isAtEnd = $state(false);
  /** The list grew after its end was in sight, so the person goes to the end once more. */
  let round = $state(0);
  let known: ReadonlySet<string> = new Set();
  $effect(() => {
    const now = new Set([...along, ...chosen].map(({ id }) => id));
    untrack(() => {
      const isMore = [...now].some((id) => !known.has(id) && !asked.has(id));
      known = new Set([...known, ...now]);
      if (!isMore || !isAtEnd) return;
      isAtEnd = false;
      round++;
    });
  });
  /** Reads all of it again. Whatever changed while the person looked stays, and says so. */
  async function isAsShown(): Promise<boolean> {
    const before = looked!;
    const goes = [...chosen, ...along].map(({ id }) => id);
    const now = await planner(data, going);
    const others = goes.filter((id) => before.prints.get(id) !== now.prints.get(id));
    const isSame = !others.length && now.plan(chosen).along.filter(({ id }) => !asked.has(id)).length === plan!.offered.length;
    if (isSame) return true;
    looked = now;
    for (const id of others) {
      changed.add(id);
      added.delete(id);
      spared.add(id);
    }
    isAtEnd = false;
    round++;
    return false;
  }
  const many = $derived(chosen.length + along.length);
  const waits = $derived(!!plan && many > 1 && !isAtEnd);
  function end(line: HTMLElement) {
    const seen = new IntersectionObserver((all) => {
      if (all.some(({ isIntersecting }) => isIntersecting)) isAtEnd = true;
    });
    seen.observe(line);
    return () => seen.disconnect();
  }
  let gone = $state(0);

  async function remove() {
    if (!plan || waits || !chosen.length) return;
    busy = true;
    gone = 0;
    failed = undefined;
    try {
      if (!(await isAsShown())) return;
      const lasts = new Set(shared.map(({ id }) => id));
      const [all, forever] = [[...chosen, ...along], forGood];
      const went = (id: string) => {
        gone++;
        ongone?.(id, forever || lasts.has(id));
      };
      const left = forever ? await clear(data, chosen, along, went) : await throwAway(data, chosen, along);
      if (!forever) for (const { id } of all) if (!left.some((one) => one.id === id)) went(id);
      if (left.length) kept = left;
      else {
        onclose();
        ondone?.(forever || shared.length === all.length);
      }
    } catch (error) {
      const ended = error instanceof NoRoom ? error.ended : [];
      for (const id of ended) ongone?.(id, true);
      if (error instanceof NoRoom) failed = ended.length ? NO_ROOM_NOW : NO_ROOM;
      else failed = "That did not work. Try again.";
    } finally {
      busy = false;
    }
  }

  const title = $derived(
    one ? `Delete “${one.name || "No name"}”?` : many === 0 ? "Delete which of these?" : many === 1 ? "Delete this one?" : `Delete these ${many}?`,
  );
  const label = $derived(
    one && many < 2 ? (one.what === "story" ? "Delete the story" : forGood ? "Delete for good" : "Delete it") : many ? `Delete ${many}` : "Delete",
  );
</script>

{#snippet all()}{#if unclear.size < going.length}<Button small disabled={busy} onclick={tickEverything}>{unclear.size ? "Tick the others" : "Tick all"}</Button>{/if}{/snippet}

{#if kept}
  <Dialog title="Not all of it could be deleted" bind:open={() => true, (open) => open || onclose()}>
    <p>These are still there:</p>
    <ul>
      {#each kept as { id, name, why } (id)}<li><b><Shown text={name || "No name"} /></b> <Shown text={why} /></li>{/each}
    </ul>
    {#snippet actions()}<Button look="main" onclick={onclose}>Close</Button>{/snippet}
  </Dialog>
{:else}
  <Dialog {title} bind:open={() => true, (open) => open || busy || onclose()}>
    {#if careful}
      <Notice look="warning">{NAME} has read text by somebody else, which may have led to this list. Look closely.</Notice>
    {/if}
    {#if left}
      <Notice>This is a part of it. {left} more did not fit on this list. Once these are gone, ask {NAME} again.</Notice>
    {/if}
    {#if !one || homes || added.size}
      {#if plan}
        {#if sections.some(({ lines }) => lines.some(({ id }) => id !== one?.id))}
          {#if careful}
            <!-- Only ticks. To delete them the person still has to go to the end. -->
            <div class="none">
              <p class="hint">{chosen.length ? "Untick what you want to keep." : `So nothing is ticked yet. Tick what should go${unclear.size ? "" : ", or all of it"}.`}</p>
              {@render all()}
            </div>
          {:else}<p class="hint">Untick what you want to keep.</p>{/if}
        {/if}
        {#if isUnsure}<Notice look="warning" title="Which one do you mean?">Some of these could be mistaken for each other, so they are not ticked. Tick what should go.</Notice>{/if}
        {#each sections as section (section.id)}
          {const lines = $derived(section.lines.filter(({ id }) => id !== one?.id))}
          {const isAny = $derived(lines.some(isGoing))}
          {const title = $derived(one ? "What belongs to it" : section.title)}
          {#if lines.length}
            <div class="group" role="group" aria-label={title}>
              <div class="head">
                <h3>{title}</h3>
                {#if lines.length > 1 && lines.some((one) => one.as === "asked" || offered.has(one.id))}
                  <Button small disabled={busy} aria-label="{isAny ? 'None' : 'All'} of {title}" onclick={() => tickAll(lines, !isAny)}>
                    {isAny ? "None" : "All"}
                  </Button>
                {/if}
              </div>
              {#each lines as line (line.id)}
                {const along = $derived(offered.get(line.id))}
                {const holder = $derived(along && heldBy(along))}
                {#if line.as === "asked"}
                  <Switch look="box" label={line.name || "No name"} hint={told(line, about(line))} disabled={busy} bind:checked={() => isGoing(line), (on) => leave(line.id, !on)} />
                {:else if line.as === "linked"}
                  <Switch look="box" label={line.name || "No name"} hint={changed.has(line.id) ? "Changed since you looked, so it stays unless you tick it again" : line.what === "story" ? `Story from this scene, ${line.more}. Tick it to delete it too` : `The scene it began from${apartFrom(line.id).whom && `, ${apartFrom(line.id).whom}`}. Tick it to delete it too${apartFrom(line.id).twins && `. ${apartFrom(line.id).twins}`}`} disabled={busy} bind:checked={() => isGoing(line), (on) => add(line.id, on)} />
                {:else if along}
                  <Switch
                    look="box"
                    label={line.name || "No name"}
                    hint={told(line, holder ? `Stays with ${holder.name ? `the character “${holder.name}”` : "somebody"}` : changed.has(line.id) ? "Changed since you looked, so it stays unless you tick it again" : spared.has(line.id) ? "Stays" : line.what === "lorebook" ? "Lorebook, only used here" : "Only used here")}
                    disabled={busy || !!holder}
                    bind:checked={() => isGoing(line), (on) => leave(line.id, !on)}
                  />
                {:else}
                  <div class="stays"><b>{line.name || "No name"}</b><p>{told(line, looked?.whyStays(line.id, chosen))}</p></div>
                {/if}
              {/each}
            </div>
          {/if}
        {/each}
      {:else if !unplanned}
        <p role="status">Looking what belongs to {one ? "it" : "them"}…</p>
      {/if}
    {/if}
    {#if one && homes && plan}
      {const { whom, twins } = $derived(apartFrom(one.id))}
      {#if whom}<p>This is the scene <Shown text={whom} />.</p>{/if}
      {#if twins}<Notice look="warning"><Shown text={twins} /></Notice>{/if}
    {/if}
    {#if stories}
      <p>
        {chosen.length === 1 ? "The story goes with all its messages and pictures" : "The stories go with all their messages and pictures"}, on every device.
      </p>
    {/if}
    {#if scenes}
      <p>
        {added.size ? "Other stories" : "Stories"} that began from {chosen.length === 1 ? "this scene" : "these scenes"} stay as they are. You cannot begin
        another one from {chosen.length === 1 ? "it" : "them"}, and {chosen.length === 1 ? "its map goes too, if it has one" : "their maps go too"}.
      </p>
    {/if}
    {#if others}
      {#if one}<p role="status">{plan ? usedBy(one.id).replace(/\.?$/, ".") : ""}{#if looked?.whenMade(one.id)}{" "}{withCapital(looked.whenMade(one.id))}.{/if}</p>{/if}
      <p>A story that uses one of them keeps a copy of its own.{#if scenesLose}{" "}A scene does not: it stays, but without them.{/if}{#if has("lorebook")}{" "}A lorebook goes with its lore.{/if}{#if plan?.named}{" "}The connections of others keep the name.{/if}</p>
    {/if}
    {#if changed.size}
      <Notice look="problem" title="Nothing is deleted yet">Something changed while you looked. It stays, and says so in the list.</Notice>
    {/if}
    {#if homes && plan && (plan.closed.length || plan.unreadable)}
      <Notice title="What belongs to {chosen.length === 1 ? 'it' : 'them'} stays in Yours">
        {#if plan.closed.length}<Shown text={whichAreClosed(plan.closed)} />{:else}Something of yours does not open on this device.{/if}
        So nobody can tell what is only in {chosen.length === 1 ? "it" : "them"}.
      </Notice>
    {/if}
    {#if shared.length && !forGood}
      <Notice look="warning" title={shared.length === 1 ? "One story is played with others" : `${shared.length} stories are played with others`}>
        <Shown text={listed.format(shared.map(({ name }) => `“${name || "No name"}”`))} /> {shared.length === 1 ? "ends for them too, so it does" : "end for them too, so they do"} not go into the trash can. {shared.length === 1 ? "It is" : "They are"} gone for good.
      </Notice>
    {/if}
    {#if plan && forGood && (stories || many > 10)}
      <p class="hint"><a href={address.security}>Save a copy of everything first</a>, if you may want some of it back.</p>
    {/if}
    {#if unplanned || failed}
      <Notice look="problem">
        {failed ?? "Your things could not be looked through, so nothing can be deleted now. Try again."}
      </Notice>
    {/if}
    {#if plan}
      {#key round}
      <!-- Whoever goes from box to box with the keyboard gets here too. -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div role="group" aria-label="What becomes of them" tabindex={many > 1 ? 0 : undefined} onfocusin={() => (isAtEnd = true)} {@attach end}>
        {#if !many || shared.length < many}<ForGood bind:checked={forGood} many={many > 1} disabled={busy} />
        {:else}<p>This cannot be undone.</p>{/if}
      </div>
      {/key}
      {#if careful}<div>{@render all()}</div>{/if}
    {/if}
    {#snippet actions()}
      {#if many > 1}
        <p class="told" role="status">
          {#if busy}{forGood ? `${gone} of ${many} deleted` : "Deleting…"}{:else if waits}Scroll to the end first, then you can delete.{/if}
        </p>
      {/if}
      <Button disabled={busy} onclick={onclose}>Keep {one ? "it" : "them"}</Button>
      <Button look="danger" {busy} disabled={!plan || waits || !chosen.length} onclick={remove}>{label}</Button>
    {/snippet}
  </Dialog>
{/if}

<style>
  ul {
    display: grid;
    gap: 8px;
    margin: 0 0 14px;
    padding: 0;
    list-style: none;
    overflow-wrap: anywhere;
  }
  .hint {
    color: var(--mut);
    font-size: 14px;
  }
  .none {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px 14px;
  }
  .none > :global(:last-child) {
    flex: none;
  }
  .told {
    flex: 1 1 100%;
    margin: 0;
    color: var(--mut);
    font-size: 14px;
    text-align: center;
  }
  .told:empty {
    display: none;
  }
  p + p {
    margin-top: 10px;
  }
  .group {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-height: 40px;
    padding-bottom: 4px;
    border-bottom: 1px solid var(--line);
  }
  h3 {
    min-width: 0;
    font-size: 18px;
  }
  /* In line with the names that have a box. */
  .stays {
    padding: 9px 0 9px 34px;
    color: var(--mut);
  }
  .stays b {
    font: 600 var(--label-size) / 26px var(--knob-font);
  }
  .stays p {
    font-size: 13.5px;
    line-height: 1.38;
  }
</style>
