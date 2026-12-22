<script lang="ts">
  import { onDestroy } from "svelte";
  import { sessionEnded } from "../account";
  import type { Inside } from "../shell/screens";
  import AiPage from "./AiPage.svelte";
  import { Models } from "./mine.svelte";

  let { data }: Inside = $props();

  // The app opens one store, and this screen goes when that closes.
  // svelte-ignore state_referenced_locally
  const models = new Models(data);
  onDestroy(() => models.close());

  $effect(() => {
    if (models.offerProblem === "signed_out") void sessionEnded();
  });
</script>

{#if !models.closed}<AiPage {models} />{/if}
