<script lang="ts">
  import { onMount } from "svelte";
  import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
  import type { Creator } from "../../protocol/Creator";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Empty from "../../ui/Empty.svelte";
  import { levelNames } from "../../ui/library";
  import LevelBadge from "../../ui/LevelBadge.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { toast } from "../../ui/toasts.svelte.ts";
  import Shown from "../characters/Shown.svelte";
  import { address } from "../shell/address";
  import Back from "./Back.svelte";
  import type { Library } from "./library.svelte";
  import { dropLink } from "./notes";
  import PenNames from "./PenNames.svelte";
  import { dayOf, isAbove, kindNames, reasons } from "./words";

  let { library }: { library: Library } = $props();

  let failed = $state("");
  const mine = $derived(library.mine);

  async function load() {
    failed = "";
    try {
      await library.refreshMine();
    } catch (error) {
      failed = library.say(error);
    }
  }
  onMount(load);

  /** Names of items that are gone, which only this browser still knows. */
  let titles = $state.raw<ReadonlyMap<string, string>>(new Map());
  $effect(() => {
    const { links } = library.notes;
    void Promise.all(
      links.map(async ({ item, source }) => {
        const found = await library.data.get<{ name?: string }>(source.id);
        return [item, (found?.state === "open" && found.content.name) || ""] as const;
      }),
    )
      .then((pairs) => (titles = new Map(pairs)))
      // The store closed, and the shell takes the page away.
      .catch(() => {});
  });

  const correctionOf = (id: string) => mine?.corrections.find((one) => one.id === id);

  let adding = $state(false);
  let renaming = $state<string>();
  let asked = $state.raw<{ withdraw: CatalogueEntry } | { delete: Creator }>();
  let open = $state(false);
  let busy = $state(false);
  let problem = $state("");

  function ask(what: NonNullable<typeof asked>) {
    asked = what;
    problem = "";
    open = true;
  }

  async function goOn() {
    if (!asked) return;
    busy = true;
    problem = "";
    try {
      if ("withdraw" in asked) {
        await library.api.withdraw(asked.withdraw.id);
        // Only the user's own note of what it was made from. It is withdrawn by now.
        await dropLink(library.data, asked.withdraw.id).catch(() => {});
        toast("Withdrawn from the library.");
      } else {
        await library.api.deleteCreator(asked.delete.id);
        toast("The pen name is gone.");
      }
      open = false;
      await Promise.all([load(), library.refresh()]);
    } catch (error) {
      problem = library.say(error, {
        conflict: "Something is still published under it. Withdraw that first.",
      });
    } finally {
      busy = false;
    }
  }
</script>

<div class="page">
  <Back href={address.library}>Library</Back>
  <div class="top">
    <h1>What you published</h1>
    {#if mine && !mine.stopped}
      <Button look="main" icon="share" href={address.libraryPublish()}>Publish</Button>
    {/if}
  </div>
  {#if failed}
    <Notice look="problem">{failed} <Button small onclick={load}>Try again</Button></Notice>
  {/if}

  {#if mine}
    {#if mine.stopped}
      <Notice look="warning" title="You cannot publish">
        Whoever runs this server has not opened publishing to your account, or has stopped it. You can
        still withdraw what is here.
      </Notice>
    {/if}
    {#each mine.taken_down as { id, reason, day } (id)}
      <Notice look="warning" title="Taken down on {dayOf(day)}">
        <Shown text={titles.get(id) || "Something you published"} /> was taken out of the library by whoever
        runs this server. The reason: {reasons[reason].label.toLowerCase()}. Your own copy is untouched.
      </Notice>
    {/each}
    {#each mine.withdrawn as { id, level, day } (id)}
      <Notice title="Withdrawn on {dayOf(day)}">
        Something you withdrew had been corrected by whoever runs this server{#if level}, who marked it
          {levelNames[level]}{/if}. They keep a line about that for 90 days. If you publish it again, give
        it the right level and themes.
      </Notice>
    {/each}

    {#if mine.items.length}
      <ul class="items" aria-label="What you published">
        {#each mine.items as entry (entry.id)}
          {const correction = $derived(correctionOf(entry.id))}
          {const tooHigh = $derived(isAbove(entry.level, mine.highest_level))}
          <li>
            <div class="what">
              <span class="first">
                <LevelBadge level={entry.level} />
                <a class="name" href={address.libraryItem(entry.id)}><Shown text={entry.name} /></a>
              </span>
              <span class="quiet">
                {kindNames[entry.kind]}, version {entry.revision}, by
                <Shown text={entry.creator.name} />
              </span>
              {#if correction}
                <span class="quiet">
                  Whoever runs this server corrected it{#if correction.level}
                    and marked it {levelNames[correction.level]}{/if}{#if correction.themes.length}
                    with the themes <Shown text={correction.themes.join(", ")} />{/if}. That stays when you
                  update it.
                </span>
              {/if}
              {#if tooHigh}
                <span class="quiet">
                  This server now takes nothing above {levelNames[mine.highest_level]}. It can stay or be
                  withdrawn, but not updated.
                </span>
              {/if}
            </div>
            <div class="buttons">
              {#if !tooHigh && !mine.stopped}
                <Button small icon="edit" href={address.libraryPublish(entry.id)}>Update</Button>
              {/if}
              <Button small icon="remove" onclick={() => ask({ withdraw: entry })}>Withdraw</Button>
            </div>
          </li>
        {/each}
      </ul>
    {:else}
      <Empty icon="library" title="Nothing yet." line="What you publish stands here.">
        <Button icon="browse" href={address.library}>See what others made</Button>
      </Empty>
    {/if}

    <section aria-labelledby="names">
      <h2 id="names">Pen names</h2>
      <p class="quiet">
        Others cannot see that two of your names belong to one person. They could guess it from the
        time if everything under both leaves at once, which happens when you delete your account. If
        that matters, withdraw things on different days first.
      </p>
      {#if mine.creators.length}
        <ul class="items" aria-label="Pen names">
          {#each mine.creators as creator (creator.id)}
            <li>
              {#if renaming === creator.id}
                <PenNames
                  {library}
                  {creator}
                  ondone={() => (renaming = undefined)}
                  oncancel={() => (renaming = undefined)}
                />
              {:else}
                <span class="name"><Shown text={creator.name} /></span>
                <div class="buttons">
                  <Button small icon="edit" onclick={() => (renaming = creator.id)}>Rename</Button>
                  <Button small icon="remove" onclick={() => ask({ delete: creator })}>Delete</Button>
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
      {#if adding}
        <PenNames {library} ondone={() => (adding = false)} oncancel={() => (adding = false)} />
      {:else if mine.creators.length < 5 && !mine.stopped}
        <div><Button icon="add" onclick={() => (adding = true)}>New pen name</Button></div>
      {/if}
    </section>
  {:else if !failed}<p role="status">Opening…</p>{/if}
</div>

{#if asked}
  <Dialog
    bind:open
    title={"withdraw" in asked ? `Withdraw ${asked.withdraw.name}?` : `Delete the name ${asked.delete.name}?`}
  >
    {#if "withdraw" in asked}
      <p>It leaves the library at once, and nobody new can open it. This cannot reach everything:</p>
      <ul>
        <li>Copies that people took stay theirs.</li>
        <li>Backups of this server may still hold it for a while.</li>
        <li>
          If there are reports about it or a correction, whoever runs the server keeps a line for 90
          days: your account, the reasons, the corrected level and the day. It holds nothing you wrote.
        </li>
      </ul>
      <p>What you have in your collection stays as it is.</p>
    {:else}
      <p>Nobody else can take the name for 90 days. A name with something published under it cannot be
        deleted.</p>
    {/if}
    {#if problem}<Notice look="problem">{problem}</Notice>{/if}
    {#snippet actions()}
      <Button onclick={() => (open = false)}>Back</Button>
      <Button look="danger" {busy} onclick={goOn}>
        {asked && "withdraw" in asked ? "Withdraw" : "Delete the name"}
      </Button>
    {/snippet}
  </Dialog>
{/if}

<style>
  .first {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
  }
  .page,
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
  .page {
    max-width: 860px;
  }
  section {
    margin-top: 18px;
  }
  .top,
  .buttons,
  .items li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }
  .top,
  .items li {
    justify-content: space-between;
  }
  h1,
  section p {
    margin: 0;
  }
  .items {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .items li {
    padding: 14px 0;
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
    overflow-wrap: anywhere;
  }
  .what {
    display: grid;
    flex: 1 1 260px;
    gap: 3px;
  }
  .name {
    font: 700 19px/1.2 var(--head);
  }
  .quiet {
    max-width: 68ch;
    color: var(--mut);
    font-size: 14px;
  }
</style>
