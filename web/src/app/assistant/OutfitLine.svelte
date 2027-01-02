<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import { longestName } from "../../ui/ledger";
  import Segments from "../../ui/Segments.svelte";
  import TextField from "../../ui/TextField.svelte";
  import Shown from "../characters/Shown.svelte";
  import type { Screen } from "../shell/address";
  import { MOST_PEOPLE } from "./missing";
  import { opener } from "./opener.svelte";
  import type { Talk } from "./talk.svelte";
  import { OutfitForm } from "./outfitform.svelte";
  import type { Worn } from "./worn";

  /** `named`: who stands on the line above. Both together name no more than a few people. */
  let { talk, screen, page, named }: { talk: Talk; screen: Screen; page: string; named: readonly string[] } = $props();

  let all = $state.raw<Worn[]>([]);
  let forms = $state.raw<{ page: string; all: readonly OutfitForm[] }>({ page: "", all: [] });
  let left = $state.raw<{ page: string; story: string; ids: readonly string[] }>();
  $effect(() => {
    let isOver = false;
    void [talk.busy, talk.changes, talk.tellings, talk.drafts.all.map(({ fields }) => fields), opener.entry];
    void talk.outfitless(screen).then((those) => !isOver && (all = those));
    return () => (isOver = true);
  });
  const open = $derived(forms.page === page ? forms.all : []);
  const shown = $derived.by(() => {
    const room = MOST_PEOPLE - named.length;
    // Somebody who stands above already is nobody more.
    return all.filter(({ id }, at) => named.includes(id) || all.slice(0, at).filter((one) => !named.includes(one.id)).length < room);
  });
  const names = $derived(new Intl.ListFormat("en").format(shown.map(({ name }) => name)));

  async function notNow() {
    const [first] = shown;
    if (!first) return;
    const { story } = first;
    const ids = await talk.leaveClothes(shown.map(({ id }) => id), story.id, true);
    if (ids?.length) left = { page, story: story.id, ids };
  }
  async function askAgain() {
    if (left && (await talk.leaveClothes(left.ids, left.story, false))) left = undefined;
  }
  const without = (form: OutfitForm) => (forms = { page, all: open.filter((one) => one !== form) });
</script>

{#if open.length}
  {#each open as form (form.id)}
    {const { worn, saved } = $derived(form)}
    <div class="outfit" role="group" aria-label="Outfit of {worn.name}">
      <h4>Outfit of <Shown text={worn.name} /></h4>
      {#if saved}
        <p role="status">
          Saved as “<Shown text={saved.name} />”{#if saved.everywhere}, for every story.{:else}, only in <Shown text={worn.story.name || "this story"} />.{/if}
        </p>
        <div class="ways">
          <Button small disabled={form.busy} onclick={() => form.undo()}>Undo</Button>
          <Button small onclick={() => without(form)}>Done</Button>
        </div>
      {:else}
        <TextField label="Name" bind:value={form.name} maxlength={longestName} />
        <TextField label="Clothes" bind:value={form.clothes} hint="With a comma between them" />
        <Segments
          label="Where the outfit of {worn.name} counts"
          bind:value={form.where}
          options={[{ value: "here", label: "This story" }, { value: "everywhere", label: "Every story" }]}
        />
        <p>
          {#if form.where === "here"}Counts only in <Shown text={worn.story.name || "this story"} />. The original stays as it is.
          {:else}Goes onto the page of <Shown text={worn.name} /> in your collection.{/if}
        </p>
        <div class="ways">
          <Button small look="main" disabled={form.busy} onclick={() => form.save()}>Save</Button>
          <Button small disabled={form.busy} onclick={() => without(form)}>Cancel</Button>
        </div>
      {/if}
      {#if form.problem}<p class="problem" role="alert">{form.problem}</p>{/if}
    </div>
  {/each}
{:else if shown.length}
  <div class="line" role="group" aria-label="Clothes that are no outfit yet">
    <p>What <Shown text={names} /> {shown.length > 1 ? "wear" : "wears"} here is not saved as an outfit yet.</p>
    <Button small onclick={() => (forms = { page, all: shown.map((one) => new OutfitForm(talk, one)) })}>Save as {shown.length > 1 ? "outfits" : "an outfit"}</Button>
    <Button small onclick={notNow}>Not now</Button>
  </div>
{:else if left?.page === page}
  <div class="line" role="group" aria-label="Clothes that are no outfit yet">
    <p role="status">Not asked again in this story.</p>
    <Button small onclick={askAgain}>Undo</Button>
  </div>
{/if}

<style>
  .line,
  .ways {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .line,
  .outfit {
    margin-top: 10px;
  }
  .line p {
    flex: 1 1 100%;
  }
  .outfit {
    display: grid;
    justify-items: start;
    gap: 10px;
    padding: 12px 14px;
    border: 1.5px dashed var(--edge);
    border-radius: var(--r-big);
    background: var(--panel);
  }
  .outfit > :global(.field) {
    width: 100%;
  }
  h4 {
    margin: 0;
    font: 700 18px/1.1 var(--head);
    overflow-wrap: anywhere;
  }
  p {
    color: var(--mut);
    overflow-wrap: anywhere;
  }
  .problem {
    color: var(--bad);
    font-weight: 600;
  }
</style>
