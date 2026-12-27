<script lang="ts">
  import { untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
  import type { Data } from "../data";
  import { type Along, clear, type Going, type Kept, planFor, type Plan } from "./clearing";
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
  let { data, going: asked, onclose, ongone, ondone }: Props = $props();
  // Whoever is gone leaves the list behind the window at once.
  const going = untrack(() => [...asked]);

  let plan = $state.raw<Plan>();
  let unplanned = $state(false);
  /** Those of the plan that the person wants to keep. */
  const spared = new SvelteSet<string>();
  let busy = $state(false);
  let failed = $state(false);
  let kept = $state.raw<readonly Kept[]>();

  untrack(() => planFor(data, going)).then(
    (found) => (plan = found),
    () => (unplanned = true),
  );

  const one = going.length === 1 ? going[0] : undefined;
  const has = (...what: Going["what"][]) => going.some((one) => what.includes(one.what));
  const stories = has("story");
  const scenes = has("scene");
  const homes = stories || scenes;
  const others = has("character", "lorebook", "lore");

  /** A lorebook stays with somebody who stays. */
  const heldBy = ({ of }: Along) => plan?.along.find(({ id }) => of.includes(id) && spared.has(id));
  const goes = (one: Along) => !spared.has(one.id) && !heldBy(one);
  const along = $derived(plan?.along.filter(goes) ?? []);

  const many = (count: number, one: string, more: string) => (count === 1 ? `the ${one}` : `the ${count} ${more}`);
  const offer = $derived.by(() => {
    const all = plan?.along ?? [];
    const people = all.filter(({ what }) => what === "character").length;
    const books = all.length - people;
    const parts = [people && many(people, "person", "people"), books && many(books, "lorebook", "lorebooks")];
    const where = going.length === 1 ? "it" : "them";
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

  async function remove() {
    if (!plan) return;
    busy = true;
    failed = false;
    try {
      const left = await clear(data, going, along, ongone);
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

  const title = one ? `Delete “${one.name || "No name"}”?` : `Delete these ${going.length}?`;
  const label = one?.what === "story" ? "Delete the story" : one ? "Delete for good" : `Delete ${going.length}`;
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
      <ul class="names">
        {#each going as { id, name, what } (id)}
          <li>
            <b><Shown text={name || "No name"} /></b>
            <span>
              {#if what === "story" || what === "scene"}{kinds[what]}
              {:else if plan}{[kinds[what], usedBy(id)].filter(Boolean).join(". ")}{/if}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
    {#if stories}
      <p>
        {one ? "The story, all its messages and its pictures are" : "The stories, all their messages and their pictures are"}
        gone for good, on every device.
      </p>
    {/if}
    {#if scenes}
      <p>
        Stories that began from {one ? "this scene" : "these scenes"} stay as they are. You cannot begin
        another one from {one ? "it" : "them"}.
      </p>
    {/if}
    {#if others}
      {#if one}<p role="status">{plan ? `${usedBy(one.id)}.` : ""}</p>{/if}
      <p>A story that uses one of them keeps a copy of its own.{#if scenesLose}{" "}A scene does not, and loses it.{/if}{#if has("lorebook")}{" "}A lorebook goes with its lore.{/if}</p>
    {/if}
    {#if plan?.along.length}
      <fieldset>
        <legend>{offer}</legend>
        {#each plan.along as one (one.id)}
          {const holder = $derived(heldBy(one))}
          <Switch
            look="box"
            label={one.name || "No name"}
            hint={holder ? `Stays with ${holder.name || "somebody"}` : one.what === "lorebook" ? "Lorebook" : undefined}
            disabled={busy || !!holder}
            bind:checked={() => goes(one), (on) => void (on ? spared.delete(one.id) : spared.add(one.id))}
          />
        {/each}
      </fieldset>
    {:else if homes && plan && (plan.closed.length || plan.unreadable)}
      <Notice title="The people in {one ? 'it' : 'them'} stay in Yours">
        {#if plan.closed.length}<Shown text={whichAreClosed(plan.closed)} />{:else}Something of yours does not open on this device.{/if}
        So nobody can tell who is only in {one ? "it" : "them"}.
      </Notice>
    {:else if homes && plan && heldByScenes.length}
      <p>
        Nobody goes with {one ? "it" : "them"}, because {heldByScenes.length === 1 ? "the scene" : "the scenes"}
        <Shown text={heldByScenes.join(", ")} /> {heldByScenes.length === 1 ? "is" : "are"} still there and
        {heldByScenes.length === 1 ? "uses" : "use"} them too.
      </p>
    {:else if homes && plan}
      <p>Nobody goes with {one ? "it" : "them"}: they are your templates, or another story or scene has them too.</p>
    {:else if homes && !unplanned}
      <p role="status">Looking who is only in {one ? "it" : "them"}…</p>
    {/if}
    {#if !stories}<p>This cannot be undone.</p>{/if}
    {#if unplanned || failed}
      <Notice look="problem">
        {unplanned ? "Your things could not be looked through, so nothing can be deleted now." : "That did not work."} Try again.
      </Notice>
    {/if}
    {#snippet actions()}
      <Button disabled={busy} onclick={onclose}>Keep {one ? "it" : "them"}</Button>
      <Button look="danger" {busy} disabled={!plan} onclick={remove}>{label}</Button>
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
  .names {
    max-height: 40svh;
    overflow-y: auto;
  }
  .names li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0 14px;
  }
  .names span {
    color: var(--mut);
    font-size: 14px;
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
