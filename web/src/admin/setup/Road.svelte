<script lang="ts" module>
  export const STEPS = ["Setup code", "Your account", "Second lock"] as const;
</script>

<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import Brand from "../../ui/Brand.svelte";
  import Icon from "../../ui/Icon.svelte";
  import { scenes } from "../../ui/scenes";

  type Props = {
    /** Which of the steps this is, from 0. Past the last one, all are done. */
    step: number;
    steps?: readonly string[];
    title: string;
    children: Snippet;
  };
  let { step, steps = STEPS, title, children }: Props = $props();

  const inn = scenes[0]!;
  let heading: HTMLElement;
  onMount(() => heading.focus());
</script>

<svelte:head><title>{title} · Setting up InnKeeper</title></svelte:head>

<!-- Setting up a new server: the inn on one side with the way there, one step on the other. -->
<div class="road">
  <aside class="darkroom">
    <img src={inn.src} alt="" style:object-position="{inn.focus * 100}% 60%" />
    <div class="shade">
      <Brand note="Setting up" />
      <nav aria-label="Steps">
        <p class="where">
          {step < steps.length ? `Step ${step + 1} of ${steps.length}: ${steps[step]}` : "All done"}
        </p>
        <ol>
          {#each steps as label, index (label)}
            <li class={{ done: index < step }} aria-current={index === step ? "step" : undefined}>
              <span class="mark" aria-hidden="true">
                {#if index < step}<Icon name="done" size={15} />{:else}{index + 1}{/if}
              </span>
              <span class="name">{label}{#if index < step}<span class="unseen">, done</span>{/if}</span>
            </li>
          {/each}
        </ol>
      </nav>
    </div>
  </aside>
  <main>
    <div class="step">
      <h1 bind:this={heading} tabindex="-1">{title}</h1>
      {@render children()}
    </div>
  </main>
</div>

<style>
  .road {
    display: grid;
    grid-template-columns: minmax(300px, 5fr) 7fr;
    min-height: 100svh;
  }
  aside {
    position: sticky;
    top: 0;
    height: 100svh;
    overflow: hidden;
    background: var(--night);
    color: var(--onwine);
  }
  img {
    position: absolute;
    width: 100%;
    height: 100%;
  }
  .shade {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 24px;
    height: 100%;
    padding: 30px 40px 40px;
    overflow-y: auto;
    background: linear-gradient(color-mix(in srgb, var(--night) 70%, #0000), #0000 20%, #0000 34%, color-mix(in srgb, var(--night) 85%, #0000) 62%, color-mix(in srgb, var(--night) 95%, #0000));
  }
  .where {
    display: none;
  }
  li {
    position: relative;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 7px 0;
  }
  /* The way from one step to the next. */
  li:not(:first-child)::before {
    content: "";
    position: absolute;
    bottom: calc(50% + 15px);
    left: 14px;
    height: calc(100% - 30px);
    border-left: 2px dotted #ffffff80;
  }
  .done:not(:first-child)::before,
  [aria-current]:not(:first-child)::before {
    border-left: 2px solid var(--lamplight);
  }
  .mark {
    display: grid;
    flex: none;
    place-items: center;
    width: 30px;
    height: 30px;
    border: 2px solid #ffffff80;
    border-radius: var(--r-round);
    background: color-mix(in srgb, var(--night) 80%, #0000);
    font-size: 14px;
    font-weight: 700;
  }
  .done .mark {
    border-color: var(--lamplight);
    color: var(--lamplight);
  }
  [aria-current] .mark {
    border-color: var(--lamplight);
    background: var(--lamplight);
    color: var(--onbrass);
  }
  [aria-current] .name {
    color: var(--lamplight);
    font-weight: 700;
  }
  main {
    position: relative;
    display: grid;
    align-items: center;
    padding: 48px 40px;
  }
  /* The picture ends in the page. This lies here because the picture's side is always dark. */
  main::before {
    content: "";
    position: absolute;
    inset: 0 100% 0 auto;
    width: 96px;
    background: linear-gradient(90deg, #0000, color-mix(in srgb, var(--bg) 22%, #0000) 45%, var(--bg));
    pointer-events: none;
  }
  .step {
    display: grid;
    gap: 20px;
    width: min(500px, 100%);
    margin: 0 auto;
  }
  h1 {
    outline: 0;
  }
  .step :global(form),
  .step :global(section) {
    display: grid;
    gap: 18px;
  }
  .step :global(.on) {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    padding-top: 4px;
  }
  @media (max-width: 820px) {
    .road {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto 1fr;
    }
    aside {
      position: relative;
      height: clamp(210px, 34svh, 340px);
    }
    main::before {
      display: none;
    }
    .shade {
      padding: 14px 18px 56px;
      background: linear-gradient(color-mix(in srgb, var(--night) 60%, #0000), #0000 40%, color-mix(in srgb, var(--night) 85%, #0000));
    }
    .where {
      display: block;
      margin-bottom: 8px;
      font-weight: 700;
      text-shadow: 0 1px 8px #000;
    }
    ol {
      display: flex;
      gap: 6px;
    }
    li {
      flex: 1;
      height: 6px;
      padding: 0;
      border-radius: min(var(--r), 3px);
      background: #ffffff59;
    }
    li.done,
    li[aria-current] {
      background: var(--lamplight);
    }
    li::before,
    .mark {
      display: none !important;
    }
    .name {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    /* The picture ends in the page, and the title begins on its end. */
    main {
      align-items: start;
      margin-top: -44px;
      padding: 32px 18px 32px;
      background: linear-gradient(#0000, var(--bg) 40px);
    }
    .step :global(.on),
    .step :global(.actions) {
      display: grid;
      gap: 8px;
    }
  }
</style>
