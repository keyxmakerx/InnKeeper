<script lang="ts">
  import { untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
  import type { Data } from "../data";
  import { type Along, clear, type Going, type Kept, planner, type Plan } from "./clearing";
  import { whichAreClosed } from "./removing";
  import Shown from "./Shown.svelte";

  type Props = {
    data: Data;
    /** What the person wants to delete. It stays the same while the window is open. */
    going: readonly Going[];
    /** Nothing was deleted, or the person has read what could not be. */
    onclose: () => void;
    /** With each that is gone. */
    ongone?: (id: string) => void;
    /** All of it is gone, and the window closes. */
    ondone?: () => void;
  };
  let { data, going: given, onclose, ongone, ondone }: Props = $props();
  // Whoever is gone leaves the list behind the window at once.
  const going = untrack(() => [...given]);

  let planWith = $state.raw<(going: readonly Going[]) => Plan>();
  let unplanned = $state(false);
  /** Those that the person leaves out: some of what they chose, or of what goes along. */
  const spared = new SvelteSet<string>();
  const asked = new Set(going.map(({ id }) => id));
  const chosen = $derived(going.filter(({ id }) => !spared.has(id)));
  /** Whoever was left out of the list is not offered again as somebody who goes along. */
  const plan = $derived.by(() => {
    const found = planWith?.(chosen);
    return found && { ...found, offered: found.along.filter(({ id }) => !asked.has(id)) };
  });
  let busy = $state(false);
  let failed = $state(false);
  let kept = $state.raw<readonly Kept[]>();

  untrack(() => planner(data, going)).then(
    (found) => (planWith = found),
    () => (unplanned = true),
  );

  const one = going.length === 1 ? going[0] : undefined;
  const has = (...what: Going["what"][]) => chosen.some((one) => what.includes(one.what));
  const stories = $derived(has("story"));
  const scenes = $derived(has("scene"));
  const homes = $derived(stories || scenes);
  const others = $derived(has("character", "lorebook", "lore"));

  /** A lorebook stays with somebody who stays. */
  const heldBy = ({ of }: Along) => plan?.along.find(({ id }) => of.includes(id) && spared.has(id));
  const goes = (one: Along) => !spared.has(one.id) && !heldBy(one);
  const along = $derived(plan?.offered.filter(goes) ?? []);

  const some = (count: number, one: string, more: string) => (count === 1 ? `the ${one}` : `the ${count} ${more}`);
  const offer = $derived.by(() => {
    const all = plan?.offered ?? [];
    const people = all.filter(({ what }) => what === "character").length;
    const books = all.length - people;
    const parts = [people && some(people, "person", "people"), books && some(books, "lorebook", "lorebooks")];
    const where = chosen.length === 1 ? "it" : "them";
    return `Also delete ${parts.filter(Boolean).join(" and ")} only in ${where}`;
  });
  const usedBy = (id: string) => {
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
  const heldByScenes = $derived((plan?.heldBy ?? []).map(({ name }) => `“${name || "No name"}”`));
  const kinds = { story: "Story", scene: "Scene", character: "", lorebook: "Lorebook", lore: "Lore" };
  const about = ({ id, what }: Going) => {
    if (spared.has(id)) return "Stays";
    const told = what === "story" || what === "scene" || !plan ? "" : usedBy(id);
    return [kinds[what], told].filter(Boolean).join(". ") || undefined;
  };
  const leave = (id: string, out: boolean) => void (out ? spared.add(id) : spared.delete(id));

  // Several go only after the person has come to the end of the list, as with terms.
  // One that fits in the window is at its end at once.
  let isAtEnd = $state(false);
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
    failed = false;
    try {
      const left = await clear(data, chosen, along, (id) => {
        gone++;
        ongone?.(id);
      });
      if (left.length) kept = left;
      else {
        onclose();
        ondone?.();
      }
    } catch {
      failed = true;
    } finally {
      busy = false;
    }
  }

  const title = $derived(
    one ? `Delete “${one.name || "No name"}”?` : chosen.length === 1 ? "Delete this one?" : `Delete these ${chosen.length}?`,
  );
  const label = $derived(
    one?.what === "story" ? "Delete the story" : one ? "Delete for good" : `Delete ${chosen.length + along.length}`,
  );
</script>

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
    {#if !one}
      <fieldset>
        <legend class="unseen">Untick what you want to keep</legend>
        <p class="hint" aria-hidden="true">Untick what you want to keep.</p>
        {#each going as it (it.id)}
          <Switch
            look="box"
            label={it.name || "No name"}
            hint={about(it)}
            disabled={busy}
            bind:checked={() => !spared.has(it.id), (on) => leave(it.id, !on)}
          />
        {/each}
      </fieldset>
    {/if}
    {#if stories}
      <p>
        {chosen.length === 1 ? "The story, all its messages and its pictures are" : "The stories, all their messages and their pictures are"}
        gone for good, on every device.
      </p>
    {/if}
    {#if scenes}
      <p>
        Stories that began from {chosen.length === 1 ? "this scene" : "these scenes"} stay as they are. You cannot begin
        another one from {chosen.length === 1 ? "it" : "them"}.
      </p>
    {/if}
    {#if others}
      {#if one}<p role="status">{plan ? `${usedBy(one.id)}.` : ""}</p>{/if}
      <p>A story that uses one of them keeps a copy of its own.{#if scenesLose}{" "}A scene does not, and loses it.{/if}{#if has("lorebook")}{" "}A lorebook goes with its lore.{/if}</p>
    {/if}
    {#if plan?.offered.length}
      <fieldset>
        <legend>{offer}</legend>
        {#each plan.offered as one (one.id)}
          {const holder = $derived(heldBy(one))}
          <Switch
            look="box"
            label={one.name || "No name"}
            hint={holder ? `Stays with ${holder.name || "somebody"}` : one.what === "lorebook" ? "Lorebook" : undefined}
            disabled={busy || !!holder}
            bind:checked={() => goes(one), (on) => leave(one.id, !on)}
          />
        {/each}
      </fieldset>
    {:else if homes && plan && (plan.closed.length || plan.unreadable)}
      <Notice title="The people in {chosen.length === 1 ? 'it' : 'them'} stay in Yours">
        {#if plan.closed.length}<Shown text={whichAreClosed(plan.closed)} />{:else}Something of yours does not open on this device.{/if}
        So nobody can tell who is only in {chosen.length === 1 ? "it" : "them"}.
      </Notice>
    {:else if homes && plan && heldByScenes.length}
      <p>
        Nobody goes with {chosen.length === 1 ? "it" : "them"}, because {heldByScenes.length === 1 ? "the scene" : "the scenes"}
        <Shown text={heldByScenes.join(", ")} /> {heldByScenes.length === 1 ? "is" : "are"} still there and
        {heldByScenes.length === 1 ? "uses" : "use"} them too.
      </p>
    {:else if homes && plan}
      <p>Nobody goes with {chosen.length === 1 ? "it" : "them"}: they are your templates, or another story or scene has them too.</p>
    {:else if homes && !unplanned}
      <p role="status">Looking who is only in {chosen.length === 1 ? "it" : "them"}…</p>
    {/if}
    {#if unplanned || failed}
      <Notice look="problem">
        {unplanned ? "Your things could not be looked through, so nothing can be deleted now." : "That did not work."} Try again.
      </Notice>
    {/if}
    {#if plan}
      <!-- Whoever goes from box to box with the keyboard gets here too. -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <p tabindex={many > 1 ? 0 : undefined} onfocus={() => (isAtEnd = true)} {@attach end}>This cannot be undone.</p>
    {/if}
    {#snippet actions()}
      {#if many > 1}
        <p class="told" role="status">
          {#if busy}{gone} of {many} deleted{:else if waits}Scroll to the end first, then you can delete.{/if}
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
  fieldset {
    min-width: 0;
    margin: 16px 0 0;
    padding: 0;
    border: 0;
    overflow-wrap: anywhere;
  }
  legend {
    padding: 0;
    font-weight: 600;
  }
</style>
