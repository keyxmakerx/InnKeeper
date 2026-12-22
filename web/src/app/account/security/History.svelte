<script lang="ts">
  import { onMount } from "svelte";
  import type { Notice as News } from "../../../protocol/Notice";
  import Notice from "../../../ui/Notice.svelte";
  import { orSignedOut } from "../account.svelte";
  import { allNotices } from "../api";
  import { said } from "../notices";
  import { words } from "../words";
  import { when } from "./when";

  let news = $state.raw<readonly News[]>();
  let problem = $state<string>();

  onMount(async () => {
    try {
      news = await orSignedOut(allNotices);
    } catch (error) {
      problem = words(error);
    }
  });
</script>

{#if problem}
  <Notice look="problem">{problem}</Notice>
{:else if news?.length === 0}
  <p>Nothing in the last 90 days.</p>
{:else if news}
  <ul>
    {#each news as { id, kind, at } (id)}
      <li><b>{when(at)}</b> {said[kind]}</li>
    {/each}
  </ul>
  <p>Nobody can clear this list.</p>
{/if}

<style>
  ul {
    display: grid;
    gap: 12px;
    margin: 0 0 14px;
    padding: 0;
    list-style: none;
  }
  b {
    display: block;
  }
  p {
    color: var(--mut);
  }
</style>
