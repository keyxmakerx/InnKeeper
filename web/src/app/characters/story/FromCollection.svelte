<script lang="ts">
  import { onDestroy } from "svelte";
  import { EngineError, openBook, openPiece } from "../../../engine";
  import type { Accent } from "../../../protocol/Accent";
  import Button from "../../../ui/Button.svelte";
  import Dialog from "../../../ui/Dialog.svelte";
  import Icon from "../../../ui/Icon.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import Portrait from "../../../ui/Portrait.svelte";
  import SearchField from "../../../ui/SearchField.svelte";
  import type { Data } from "../../data";
  import { homesOf, whereItStands } from "../homes";
  import { originsOf } from "../origin";
  import { Pictures } from "../pictures.svelte";
  import { readable } from "../records";

  type Props = {
    data: Data;
    what: "character" | "lorebook";
    /** Ids of those that are there already. */
    have: readonly string[];
    onclose: () => void;
    onpick: (ids: string[]) => Promise<unknown>;
  };
  let { data, what, have, onclose, onpick }: Props = $props();

  /** `home` says where one stands that was made for another story. */
  type Line = { home?: string; id: string; name: string; line: string; tags: string; picture: string | null; accent?: Accent };

  // svelte-ignore state_referenced_locally
  const pictures = new Pictures(data);
  onDestroy(() => pictures.close());

  let open = $state(true);
  let all = $state.raw<Line[]>();
  let origins = $state.raw<ReadonlyMap<string, string>>(new Map());
  let query = $state("");
  let picked = $state<string[]>([]);
  let busy = $state(false);
  let problem = $state("");

  /** None if a newer version of the app wrote it. */
  function lineOf(id: string, content: unknown): Line[] {
    try {
      const one = what === "character" ? openPiece(content) : openBook(content);
      const accent = ("accent" in one && one.accent) || undefined;
      const home = one.for_story ? "Made for a story" : undefined;
      return [{ home, id, name: one.name, line: one.summary, tags: one.tags.join(" "), picture: one.picture, accent }];
    } catch (error) {
      if (error instanceof EngineError) return [];
      throw error;
    }
  }
  async function load() {
    const items = await data.list(what);
    all = items
      .flatMap((item) => (item.state === "open" && !have.includes(item.id) ? lineOf(item.id, item.content) : []))
      .sort((a, b) => Number(!!a.home) - Number(!!b.home) || a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (all.some(({ home }) => home)) {
      // It only says more about them, so the list does not wait for it.
      const homes = await homesOf(data).catch(() => []);
      if (homes.length) all = all.map((one) => (one.home ? { ...one, home: whereItStands(one.id, homes) } : one));
    }
    // Also those that are here already count, so that each is called as in the collection.
    if (what === "character") origins = await originsOf(data, readable(items, openPiece)).catch(() => origins);
  }
  load().catch(() => (problem = "Your collection could not be opened."));

  const MOST = 60;
  const found = $derived.by(() => {
    const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return (all ?? []).filter(({ name, line, tags }) => {
      const text = `${name} ${line} ${tags}`.toLocaleLowerCase();
      return words.every((word) => text.includes(word));
    });
  });
  const shown = $derived(found.slice(0, MOST));
  $effect(() => {
    for (const { picture } of shown) pictures.want(picture);
  });

  const names = { character: ["character", "characters"], lorebook: ["lorebook", "lorebooks"] } as const;
  const [one, many] = $derived(names[what]);

  async function add() {
    busy = true;
    problem = "";
    try {
      await onpick(picked);
      open = false;
    } catch {
      problem = "They could not be added. Try again.";
    } finally {
      busy = false;
    }
  }
</script>

<Dialog bind:open title="Add from your collection" {onclose}>
  <div class="all">
    <SearchField label="Search {many}" bind:value={query} />
    <p class="count" role="status">
      {#if !all}{problem ? "" : "Looking…"}
      {:else if !all.length}Your collection has no {what === "character" ? "characters" : "lorebooks"} that are not here already.
      {:else if found.length > MOST}The first {MOST} of {found.length}. Type to find the others.
      {:else}{found.length} found{/if}
    </p>
    <ul aria-label={many}>
      {#each shown as { id, home, name, line, picture, accent } (id)}
        <li>
          <label>
            <input type="checkbox" value={id} bind:group={picked} />
            {#if what === "character"}<Portrait name={name || "?"} src={pictures.get(picture)} {accent} size="small" />
            {:else}<Icon name="book" />{/if}
            <span class="words">
              <span class="name">{name || "No name"}</span>
              {#if origins.has(id) || home}<span class="line">{origins.get(id) ?? home}</span>{/if}
              {#if line}<span class="line">{line}</span>{/if}
            </span>
          </label>
        </li>
      {/each}
    </ul>
    {#if problem}<Notice look="problem">{problem}</Notice>{/if}
  </div>
  {#snippet actions()}
    <Button onclick={() => (open = false)}>Cancel</Button>
    <Button look="main" {busy} disabled={!picked.length} onclick={add}>
      {picked.length ? `Add ${picked.length} ${picked.length === 1 ? one : many}` : "Add"}
    </Button>
  {/snippet}
</Dialog>

<style>
  .all {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
  .count,
  .line {
    color: var(--mut);
    font-size: 14px;
  }
  label {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    padding: 6px 4px;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
    cursor: pointer;
  }
  label:hover {
    background: linear-gradient(90deg, #0000, var(--soft) 12% 88%, #0000);
  }
  input {
    flex: none;
    width: 20px;
    height: 20px;
    accent-color: var(--acc);
  }
  .words {
    display: grid;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .name {
    font-weight: 600;
  }
</style>
