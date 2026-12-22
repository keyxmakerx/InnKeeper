<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import SourceLink from "../../ui/SourceLink.svelte";
  import TopFrame from "../../ui/TopFrame.svelte";

  let { title, children }: { title: string; children: Snippet } = $props();
  let heading: HTMLElement;

  onMount(() => heading.focus());
</script>

<svelte:head><title>{title} · InnKeeper admin</title></svelte:head>

<!-- A page before the desk: one narrow column with a form. -->
<TopFrame note="Admin">
  <div class="door">
    <h1 bind:this={heading} tabindex="-1">{title}</h1>
    {@render children()}
    <SourceLink />
  </div>
</TopFrame>

<style>
  .door {
    display: grid;
    gap: 20px;
    max-width: 460px;
    margin: 4vh auto 0;
  }
  h1 {
    outline: 0;
  }
  .door :global(form) {
    display: grid;
    gap: 18px;
  }
</style>
