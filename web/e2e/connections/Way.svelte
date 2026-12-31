<script lang="ts">
  import { untrack } from "svelte";
  import Button from "../../src/ui/Button.svelte";
  import Icon from "../../src/ui/Icon.svelte";
  import Segments from "../../src/ui/Segments.svelte";
  import { type Look, lookNames, looks, showLook } from "../../src/ui/theme";
  import Toasts from "../../src/ui/Toasts.svelte";
  import Keeper from "./Keeper.svelte";
  import Person from "./Person.svelte";
  import Picture from "./Picture.svelte";
  import Play from "./Play.svelte";
  import { scene, Town } from "./town.svelte";
  type Props = { step?: number; view?: string; look?: Look };
  let start: Props = $props();
  const first = untrack(() => ({ ...start }));
  const steps = [
    { name: "Choose yourself", short: "“Goes with” was empty, and you were not in its list.", guide: "Scroll down to Connections. Press Person and choose yourself, you stand first." },
    { name: "Let Keeper fill it in", short: "Home, family, friends and lore. You keep what fits.", guide: "Press a line to read it, or Keep all. One is a secret and stays covered." },
    { name: "Change a line", short: "Both sides stand beside each other.", guide: "Press Tobias, change a word or his line, then Done. His page changes too." },
    { name: "The mind map", short: "Press through the whole town.", guide: "Press a face to read the line. Press it again and it goes to the middle." },
    { name: "While you play", short: "Only a few lines go along.", guide: "Press Here, then “Who they are to each other”." },
  ];
  let step = $state(first.step ?? 0);
  let look = $state<Look>(first.look ?? "velvet");
  let town = $state.raw(new Town());
  let who = $state("vera");
  let middle = $state("vera");
  let cameFrom = $state<"page" | "play">("page");
  untrack(() => { if (step > 2) town.keepAll(); if (step === 2) town.you(); });
  function to(next: number) {
    if (next === 1) [town, who] = [new Town(), "vera"];
    if (next === 2 || next === 3) who = "vera";
    if (next === 2) town.you();
    if (next >= 3) town.keepAll();
    if (next === 4) [middle, cameFrom] = ["vera", "page"];
    step = next;
  }
  function picture(id: string, from: "page" | "play" = "page") { [middle, cameFrom, step] = [id, from, 4]; }
  function visit(id: string) { [who, step] = [id, 3]; }
</script>
{#if step === 0}
  <main class="cover">
    <div class="in">
      <header>
        <img src={scene} alt="" />
        <h1>Who belongs to whom</h1>
        <p>Open a character and see where they live and who their people are, with one line for each. The narrator reads those lines, Keeper can write them, and a mind map shows all of it.</p>
        <div class="go"><Button look="main" icon="play" onclick={() => to(1)}>Walk through it</Button></div>
        <p class="note">A drawing to press, with a made-up town. Not in the app yet. No AI is asked.</p>
      </header>
      <div>
        <ol>{#each steps as one, at (one.name)}<li><button type="button" onclick={() => to(at + 1)}><i>{at + 1}</i><span><b>{one.name}</b>{one.short}</span><Icon name="next" size={18} /></button></li>{/each}</ol>
        <h2>In which look</h2>
        <Segments label="Look" options={looks.map((value) => ({ value, label: lookNames[value].label }))} bind:value={() => look, (to) => showLook((look = to))} />
      </div>
    </div>
  </main>
{:else}
  <div class="walk">
    <!-- Only this does not belong to the app. -->
    <aside aria-label="Guide">
      <div class="line">
        <button type="button" class="over" onclick={() => to(0)}>Overview</button>
        <span class="dots">{#each steps as one, at (one.name)}<button type="button" class={{ on: step === at + 1 }} aria-label="{at + 1}. {one.name}" aria-current={step === at + 1 ? "step" : undefined} onclick={() => to(at + 1)}><i>{at + 1}</i></button>{/each}</span>
        <button type="button" class="next" onclick={() => to(step === 5 ? 0 : step + 1)}>{step === 5 ? "Done" : "Next"}</button>
      </div>
      <p aria-live="polite"><b>{steps[step - 1]!.name}.</b> {steps[step - 1]!.guide}</p>
    </aside>
    <div class="hold">
      {#if step <= 3}
        <Person {town} id={who} onvisit={(id) => (who = id)} onkeeper={() => { to(2); }} onpicture={() => picture(who)} onchanged={() => {}} />
        {#if step === 2}<Keeper {town} onclose={() => (step = 3)} onpicture={() => picture("vera")} />{/if}
      {:else if step === 4}<Picture {town} start={middle} view={first.view} backTo={cameFrom === "play" ? "The story" : "Vera"} onback={() => (cameFrom === "play" ? (step = 5) : visit("vera"))} onvisit={visit} />
      {:else}<Play {town} onpicture={(id) => picture(id, "play")} onvisit={visit} />{/if}
    </div>
    <Toasts />
  </div>
{/if}
<style>
  .walk { position: fixed; inset: 0; display: grid; grid-template-rows: auto minmax(0, 1fr); }
  .hold { position: relative; contain: strict; }
  aside { padding: 4px 12px 9px; background: #f4efe4; color: #1c1a17; font: 400 14px/1.32 system-ui, sans-serif; }
  aside p { min-height: 2.64em; max-width: 900px; margin: 0 auto; }
  .line { display: flex; align-items: center; justify-content: space-between; max-width: 900px; margin: 0 auto; }
  aside button { min-height: 44px; color: inherit; font: 600 14px system-ui, sans-serif; }
  .over { text-decoration: underline; text-underline-offset: 3px; }
  .next { min-height: 34px !important; padding: 0 16px; border-radius: 8px; background: #1c1a17; color: #fff !important; }
  .dots { display: flex; }
  .dots button { display: grid; place-items: center; width: 36px; }
  .dots i { display: grid; place-items: center; width: 25px; height: 25px; border-radius: 50%; font: 600 13px system-ui; }
  .dots .on i { background: #1c1a17; color: #fff; }
  aside button:focus-visible { outline: 3px solid #1c1a17; outline-offset: -4px; }
  .cover { position: fixed; inset: 0; overflow-y: auto; background: var(--bg); }
  .in { display: grid; gap: 24px; max-width: 480px; margin: 0 auto; padding: 16px 16px 32px; }
  header img { width: 100%; height: 170px; object-fit: cover; border-radius: var(--r-pic); }
  h1 { margin-top: 14px; font-size: 32px; }
  h2 { margin: 20px 0 6px; font-size: 17px; }
  header p { margin-top: 8px; font-size: 16px; line-height: 1.45; }
  .note { color: var(--mut); font-size: 14px !important; }
  .go { display: grid; margin-top: 14px; }
  .go :global(.button) { min-height: 52px; }
  ol { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
  li button { display: flex; align-items: center; gap: 14px; width: 100%; padding: 11px 14px; border-radius: var(--r); background: var(--panel); text-align: left; }
  li button:hover { background: var(--soft); }
  li i { flex: none; width: 24px; color: var(--acc); font: 700 24px/1 var(--head); text-align: center; }
  li span { flex: 1; color: var(--mut); font-size: 14.5px; line-height: 1.35; }
  li b { display: block; color: var(--ink); font: 700 17px/1.25 var(--head); }
  @media (min-width: 900px) {
    .in { grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: 56px; max-width: 1080px; padding: 48px 32px; }
    header img { height: 300px; }
    h1 { font-size: 44px; }
    header p { font-size: 17px; }
    aside p { min-height: 1.32em; }
  }
</style>
