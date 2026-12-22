<script lang="ts">
  import { onDestroy } from "svelte";
  import type { LibraryPage } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import Browse from "./Browse.svelte";
  import CreatorPage from "./CreatorPage.svelte";
  import ItemPage from "./ItemPage.svelte";
  import { Library } from "./library.svelte";
  import PublishPage from "./PublishPage.svelte";
  import Yours from "./Yours.svelte";

  let { account, data, page }: Inside & { page: LibraryPage } = $props();

  // The shell makes a new screen for another store.
  // svelte-ignore state_referenced_locally
  const library = new Library(data);
  onDestroy(() => library.close());

  $effect(() => {
    // Each page someone opens looks for what is new.
    void page;
    void library.refresh();
  });
</script>

{#if page.at === "browse"}<Browse {library} />
{:else if page.at === "yours"}<Yours {library} />
{:else if page.at === "item"}
  {#key page.id}<ItemPage {library} id={page.id} />{/key}
{:else if page.at === "creator"}<CreatorPage {library} id={page.id} />
{:else}
  {#key page.id}<PublishPage {library} email={account.email} update={page.id} />{/key}
{/if}
