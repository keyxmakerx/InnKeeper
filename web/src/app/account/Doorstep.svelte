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
  import { MediaQuery } from "svelte/reactivity";
  import Brand from "../../ui/Brand.svelte";
  import Icon from "../../ui/Icon.svelte";
  import SceneShow from "../../ui/SceneShow.svelte";
  import SourceLink from "../../ui/SourceLink.svelte";

  const SAFE = "What you write is locked in your browser, and saved so only you can open it.";

  let { title, children }: { title: string; children: Snippet } = $props();
  let heading: HTMLElement;
  /** The picture is above the form, and ends the way the look ends a picture. */
  const above = new MediaQuery("max-width: 820px");

  onMount(() => {
    if (entered) heading.focus();
    hasEntered();
  });
</script>

<svelte:head><title>{title} · InnKeeper</title></svelte:head>

<!-- Every page before the app itself: painted scenes and a form. -->
<div class="doorstep">
  <header class={{ melts: above.current }}>
    <SceneShow calm>
      {#snippet top()}<Brand />{/snippet}
      <p class="line">Come in and close the door behind you.</p>
      <p>{SAFE}</p>
    </SceneShow>
  </header>
  <main>
    <h1 bind:this={heading} tabindex="-1">{title}</h1>
    {@render children()}
    <!-- On a phone the picture is too small for words. -->
    <p class="safe"><Icon name="lock" size={18} />{SAFE}</p>
    <SourceLink />
  </main>
</div>

<style>
  .doorstep {
    display: grid;
    grid-template-columns: minmax(0, 1fr) clamp(400px, 36vw, 560px);
    min-height: 100dvh;
  }
  /* The picture reaches a little under the form's side and fades into it. */
  header {
    position: sticky;
    top: 0;
    height: 100dvh;
    margin-right: -28px;
    isolation: isolate;
    --beside: 28px;
  }
  header::after {
    content: "";
    position: absolute;
    inset: 0 0 0 auto;
    width: 96px;
    background: linear-gradient(90deg, #0000, color-mix(in srgb, var(--bg) 22%, #0000) 45%, var(--bg));
    pointer-events: none;
  }
  .line {
    color: #fff;
    font: 600 clamp(29px, 3.4vw, 50px) / 1.06 var(--head);
    text-wrap: balance;
  }
  .safe {
    display: none;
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
      grid-template-rows: clamp(190px, 34svh, 340px) 1fr;
    }
    header {
      position: relative;
      height: auto;
      min-height: 0;
      margin: 0;
      --beside: 0px;
      --melt: 130px;
    }
    header::after {
      display: none;
    }
    .safe {
      display: flex;
      gap: 10px;
      color: var(--mut);
      font-size: 14px;
      line-height: 1.4;
    }
    main {
      align-content: start;
      gap: 18px;
      padding: 14px 18px 28px;
    }
    h1 {
      font-size: 32px;
    }
    /* One below the other, as wide as the fields. */
    main :global(form .actions) {
      display: grid;
      gap: 8px;
    }
  }
</style>
