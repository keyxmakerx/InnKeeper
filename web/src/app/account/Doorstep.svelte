<script lang="ts" module>
  let entered = false;

  /** From here on, a new page takes the focus. The first one leaves it alone. */
  export function hasEntered(): void {
    entered = true;
  }
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import { onMount } from "svelte";
  import Brand from "../../ui/Brand.svelte";
  import SceneShow from "../../ui/SceneShow.svelte";
  import SourceLink from "../../ui/SourceLink.svelte";

  let { title, children }: { title: string; children: Snippet } = $props();
  let heading: HTMLElement;

  onMount(() => {
    if (entered) heading.focus();
    hasEntered();
  });
</script>

<svelte:head><title>{title} · InnKeeper</title></svelte:head>

<!-- Every page before the app itself: painted scenes and a form. -->
<div class="doorstep">
  <header>
    <SceneShow>
      {#snippet top()}<Brand />{/snippet}
      <p class="line">Come in and close the door behind you.</p>
      <p>What you write is locked in your browser, and saved so only you can open it.</p>
    </SceneShow>
  </header>
  <main>
    <h1 bind:this={heading} tabindex="-1">{title}</h1>
    {@render children()}
    <SourceLink />
  </main>
</div>

<style>
  .doorstep {
    display: grid;
    grid-template-columns: minmax(0, 1fr) clamp(400px, 36vw, 560px);
    min-height: 100dvh;
  }
  header {
    position: sticky;
    top: 0;
    height: 100dvh;
  }
  .line {
    color: #fff;
    font: 600 clamp(29px, 3.4vw, 50px) / 1.06 var(--head);
    text-wrap: balance;
  }
  main {
    display: grid;
    align-content: center;
    gap: 20px;
    padding: 32px;
  }
  h1 {
    font-size: 36px;
    outline: 0;
  }
  main :global(form) {
    display: grid;
    gap: 18px;
  }
  main :global(.actions) {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  @media (max-width: 820px) {
    .doorstep {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: max(330px, 46svh) 1fr;
    }
    header {
      position: static;
      height: auto;
      min-height: 0;
    }
    main {
      align-content: start;
      padding: 22px 16px 28px;
    }
    h1 {
      font-size: 31px;
    }
  }
</style>
