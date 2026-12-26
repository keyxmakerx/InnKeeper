<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { LibraryPage } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import Examples from "../home/Examples.svelte";
  import Browse from "./Browse.svelte";
  import ItemPage from "./ItemPage.svelte";
  import { Library } from "./library.svelte";
  import PublishPage from "./PublishPage.svelte";
  import Yours from "./Yours.svelte";

  let { page, ...inside }: Inside & { page: LibraryPage } = $props();
  const { account, data } = $derived(inside);

  // The shell makes a new screen for another store.
  // svelte-ignore state_referenced_locally
  const library = new Library(data);
  onDestroy(() => library.close());

  $effect(() => {
    // Each page someone opens looks for what is new.
    void page;
    // It reads the list that it then replaces, which must not start it again.
    void untrack(() => library.refresh());
  });
</script>

{#snippet ready()}<Examples {...inside} />{/snippet}

{#if page.at === "browse"}<Browse {library} only={page.only} {ready} />
{:else if page.at === "yours"}<Yours {library} />
{:else if page.at === "item"}
  {#key page.id}<ItemPage {library} id={page.id} />{/key}
{:else if page.at === "creator"}
  {#key page.id}<Browse {library} by={page.id} />{/key}
{:else}
  {#key page.id ?? page.map?.map}<PublishPage {library} email={account.email} update={page.id} map={page.map} />{/key}
{/if}
