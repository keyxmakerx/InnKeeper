<script lang="ts">
  import Button from "../../../src/ui/Button.svelte";
  import CharacterCard from "../../../src/ui/CharacterCard.svelte";
  import Dialog from "../../../src/ui/Dialog.svelte";
  import Fold from "../../../src/ui/Fold.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import Notice from "../../../src/ui/Notice.svelte";
  import OptionCards from "../../../src/ui/OptionCards.svelte";
  import { tintClass } from "../../../src/ui/theme";
  import { toast } from "../../../src/ui/toasts.svelte.ts";
  import LevelBadge from "../../../src/ui/LevelBadge.svelte";
  import type { Item } from "./data";

  type Props = { item: Item; gate?: boolean };
  let { item, gate = false }: Props = $props();

  let shown = $state(false);
  let spoiled = $state(false);
  let taken = $state(false);
  let changes = $state(false);
  let reporting = $state(false);
  let reason = $state<string>();
  const old = $derived(item.mine === "old" && !taken);
  const have = $derived(taken || item.mine !== undefined);
  const inside = {
    scene: [
      { title: "Ways to begin", count: 3, list: ["By the front door", "Through the back", "You wake there"] },
      { title: "Places and things", count: 8, list: ["The far room", "A ticket with your name on it", "The clock that is right", "And 5 more"] },
      { title: "Rules", count: 2, list: ["It is over at sunrise", "Nobody uses their own name"] },
    ],
    person: [
      { title: "Sections", count: 4, list: ["Appearance", "How they talk", "What they want", "Where they come from"] },
      { title: "First words", count: 2, list: ["“You are early. Good.”", "“Mind the third step.”"] },
    ],
    lore: [
      { title: "Places", count: 18, list: ["Carrow Point", "The Drowned Market", "And 16 more"] },
      { title: "Groups", count: 9, list: ["The Lampkeepers", "And 8 more"] },
      { title: "Things", count: 15, list: ["Saltglass", "And 14 more"] },
    ],
  };
  const reasons = [
    { value: "minors", label: "Someone under 18", about: "Sexual content with anyone under 18. Read first, always." },
    { value: "level", label: "Marked wrongly", about: "It belongs at a higher level, or a theme is not named." },
    { value: "person", label: "A real person", about: "Their private details, or their likeness." },
    { value: "copied", label: "Someone else’s work", about: "Published by somebody who did not make it." },
    { value: "illegal", label: "Against the law", about: "Something else that may not be shared at all." },
    { value: "other", label: "Something else", about: "None of these." },
  ];
</script>

<article class={tintClass(item.accent)}>
  {#if gate && !shown}
    <div class="gate">
      <div class="badge"><LevelBadge level={item.level} large /></div>
      <h1>{item.title}</h1>
      <p>You chose not to see things like this{#if item.themes}, with these themes:{:else}.{/if}</p>
      <ul class="tags">{#each item.themes ?? [] as theme (theme)}<li>{theme}</li>{/each}</ul>
      <div class="row">
        <Button look="main" href="#library">Back to the library</Button>
        <Button onclick={() => (shown = true)}>Open it this once</Button>
      </div>
    </div>
  {:else}
    <header class="darkroom">
      <div class="view melts">{#if item.src}<img src={item.src} alt="" class={item.kind} />{/if}</div>
      <div class="over">
        <a class="back" href="#library"><Icon name="back" size={18} />Library</a>
        <div class="badge"><LevelBadge level={item.level} large /></div>
        <h1>{item.title}</h1>
        <p class="line">{item.line}</p>
        <p class="by">by <a href="#creator-{item.by}">{item.by}</a></p>
        <div class="row">
          {#if old}
            <Button look="main" onclick={() => (changes = true)}>See what is new</Button>
            <Button href="#library">Open my copy</Button>
          {:else if have}
            <Button look="main">Open my copy</Button>
          {:else}
            <Button look="main" icon="copy" onclick={() => { taken = true; toast("Copied to your stories. Nobody sees what you do with it."); }}>Make it mine</Button>
          {/if}
        </div>
      </div>
    </header>

    <div class="cols">
      <div class="main">
        <p class="blurb">
          {#if item.id === "circus"}The lamps are lit early. Nobody agrees on when the tent went up, or who paid for the tickets in everyone’s pockets. Come alone or bring somebody. There are three ways in, and one of them is through the lions.
          {:else if item.kind === "scene"}Everyone here arrived tonight and nobody has said why. Come alone or bring somebody, and take your time: the story waits for you.
          {:else if item.kind === "lore"}Take all of it or only a few entries. Each one is told when it matters and keeps quiet when it does not.
          {:else}Made to stand in any story: nothing about them depends on a place or a time.{/if}
        </p>
        {#if item.cast}
          <h2>Who you will meet</h2>
          <ul class="cast">
            {#each item.cast as one (one.name)}
              <li><CharacterCard name={one.name} line={one.line} src={one.src} accent={one.accent} /></li>
            {/each}
          </ul>
        {/if}
        <h2>What comes with it</h2>
        {#each item.kind === "map" ? [] : inside[item.kind] as part (part.title)}
          <Fold title={part.title} count={part.count}>
            <ul class="list">{#each part.list as one (one)}<li>{one}</li>{/each}</ul>
          </Fold>
        {/each}
        <div class="spoiler">
          {#if spoiled}
            <p><b>What happens at midnight.</b> Somebody counts the guests twice. The second number is the true one.</p>
          {:else}
            <p><b>For the narrator only.</b> 2 parts that would spoil it for you.</p>
            <Button small icon="show" onclick={() => (spoiled = true)}>Show anyway</Button>
          {/if}
        </div>
      </div>
      <aside>
        <dl>
          {#if item.themes}<dt>Themes</dt><dd>{item.themes.join(", ")}</dd>{/if}
          <dt>Tags</dt>
          <dd class="tags">{#each item.tags as tag (tag)}<a href="#library">{tag}</a>{/each}</dd>
          <dt>Newest version</dt>
          <dd>Version 4, {item.when}<br /><span class="mut">“Two more endings, and the lions have names.”</span></dd>
        </dl>
        <button class="report" type="button" onclick={() => (reporting = true)}><Icon name="banner" size={16} />Report this</button>
      </aside>
    </div>
  {/if}
</article>

<Dialog bind:open={changes} title="What is new in version 4" wide>
  <p class="mut">Your copy is version 3. Stories you are already playing stay as they are.</p>
  <ul class="diff">
    <li><b>New</b><div><h3>Two endings</h3><p>“The tent stays” and “You take the ringmaster’s hat”.</p></div></li>
    <li><b>Changed</b><div><h3>The lions</h3><p><del>Two lions, both asleep.</del> <ins>Two lions, Duke and Marigold. Only Duke is asleep.</ins></p></div></li>
    <li><b>Yours</b><div><h3>Maren</h3><p>You changed how she talks. That stays, whatever you choose.</p></div></li>
  </ul>
  {#snippet actions()}
    <Button onclick={() => (changes = false)}>Not now</Button>
    <Button look="main" onclick={() => { taken = true; changes = false; toast("Your copy is now version 4"); }}>Update my copy</Button>
  {/snippet}
</Dialog>

<Dialog bind:open={reporting} title="What is wrong with it?">
  <OptionCards label="Reason" options={reasons} bind:value={reason} />
  <div class="note"><Notice>The people who run this server see the report, and not who sent it.</Notice></div>
  {#snippet actions()}
    <Button onclick={() => (reporting = false)}>Cancel</Button>
    <Button look="main" disabled={!reason} onclick={() => { reporting = false; toast("Reported. Thank you."); }}>Send report</Button>
  {/snippet}
</Dialog>

<style>
  .badge {
    margin-bottom: 8px;
  }
  header {
    position: relative;
    display: grid;
    min-height: 380px;
    margin: -26px -30px 0;
    color: var(--ink);
  }
  .view {
    --melt: 90px;
    position: absolute;
    inset: 0;
    overflow: hidden;
    background: linear-gradient(#230912, var(--wine));
  }
  .view::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(78deg, #1a0a10f0 5%, #1a0a10c0 48%, #1a0a1000 80%);
  }
  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  img.person {
    inset: 24px 8% 0 auto;
    width: 300px;
    height: auto;
    border-radius: 200px 200px 0 0;
    object-position: 50% 0;
  }
  .over {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 8px;
    padding: 60px 30px 40px;
  }
  .back {
    position: absolute;
    top: 12px;
    left: 22px;
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    color: inherit;
    font-weight: 600;
    text-decoration: none;
  }
  h1 {
    max-width: 620px;
    font-size: 46px;
    line-height: 1;
  }
  .line {
    max-width: 480px;
    font-size: 17px;
  }
  .by a {
    font-weight: 600;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 8px;
  }
  .cols {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 260px;
    gap: 44px;
    max-width: 1040px;
    padding-top: 26px;
  }
  .blurb {
    max-width: 62ch;
    font-size: 17px;
    line-height: 1.6;
  }
  h2 {
    margin: 32px 0 10px;
  }
  .cast {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
    gap: 18px;
  }
  .list {
    padding-left: 2px;
    line-height: 1.9;
  }
  .spoiler {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: 18px;
    padding: 12px 14px;
    border: 1.5px dashed var(--edge);
    border-radius: var(--r);
  }
  dt {
    margin-top: 18px;
    color: var(--mut);
    font-size: 14px;
  }
  dt:first-child {
    margin-top: 0;
  }
  .mut {
    color: var(--mut);
  }
  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 4px;
  }
  .tags > * {
    display: inline-flex;
    align-items: center;
    min-height: 32px;
    padding: 0 11px;
    border-radius: var(--r);
    background: var(--soft);
    color: var(--ink);
    font-size: 14px;
    font-weight: 600;
    text-decoration: none;
  }
  .report {
    display: flex;
    align-items: center;
    gap: 7px;
    min-height: 44px;
    margin-top: 18px;
    color: var(--mut);
    font-size: 14px;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .note {
    margin-top: 14px;
  }
  .gate {
    max-width: 520px;
    margin: 10vh auto 0;
  }
  .gate h1 {
    margin-bottom: 14px;
  }
  .gate .tags {
    margin: 12px 0 20px;
  }
  .diff li {
    display: grid;
    grid-template-columns: 80px minmax(0, 1fr);
    gap: 12px;
    padding: 14px 0;
    border-bottom: 1px solid var(--line);
  }
  .diff b {
    color: var(--mut);
    font-size: 14px;
  }
  del {
    color: var(--mut);
  }
  ins {
    background: var(--mark);
    color: var(--onmark);
    text-decoration: none;
  }
  @media (max-width: 640px) {
    header {
      min-height: 420px;
      margin: -18px -16px 0;
    }
    .over {
      padding: 170px 16px 34px;
    }
    .view::after {
      background: linear-gradient(#1a0a10d0, #1a0a1000 20%, #1a0a1000 30%, #1a0a10e8 62%);
    }
    img.scene {
      height: 78%;
      mask-image: linear-gradient(#000 70%, #0000);
    }
    img.person {
      inset: 0;
      width: 100%;
      border-radius: 0;
    }
    .back {
      top: 4px;
      left: 10px;
    }
    h1 {
      font-size: 36px;
    }
    .cols {
      grid-template-columns: minmax(0, 1fr);
      gap: 28px;
    }
    .cast {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
    }
    .diff li {
      grid-template-columns: minmax(0, 1fr);
      gap: 2px;
    }
    .tags > * {
      min-height: 44px;
    }
  }
</style>
