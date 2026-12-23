<script lang="ts">
  import Banner from "../../../src/ui/Banner.svelte";
  import Button from "../../../src/ui/Button.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import ModelTag from "../../../src/ui/ModelTag.svelte";
  import Notice from "../../../src/ui/Notice.svelte";
  import Panel from "../../../src/ui/Panel.svelte";
  import Portrait from "../../../src/ui/Portrait.svelte";
  import Switch from "../../../src/ui/Switch.svelte";
  import TextField from "../../../src/ui/TextField.svelte";
  import { lantern } from "./data";
  import Code from "../../../src/ui/Code.svelte";
  import { admin, code, personas } from "./players";

  const mine = [personas.mara, personas.keeper, personas.tam];
  let who = $state<string>();
  let name = $state("");
  let reads = $state(false);
  let grown = $state(false);
  let asked = $state(false);
  const chosen = $derived(mine.find((one) => one.id === who));
</script>

<div class="page">
  <Banner kind="Robin invites you to play" title={lantern.title} />
  {#if asked && chosen}
    <div class="wait">
      <Portrait {...chosen} size="large" />
      <div>
        <h2>Waiting for Robin to let you in</h2>
        <p>Robin sees that <b>{name}</b> would like to play <b>{chosen.name}</b>. Tell Robin this code, by phone or in person. It shows them that it is you.</p>
        <Code letters={code} />
        <p class="mut">You can close this page. The story appears under Stories once you are in.</p>
        <div class="row"><Button href="#together">See what comes next</Button><Button onclick={() => (asked = false)}>Take it back</Button></div>
      </div>
    </div>
  {:else}
    <Panel title="Who do you play?" line="What is open about them, everybody sees. Their private parts only Robin can read." icon="person">
      <div class="mine" role="radiogroup" aria-label="Who do you play?">
        {#each mine as one (one.id)}
          <label><input type="radio" name="who" value={one.id} bind:group={who} /><Portrait {...one} size="large" /><b>{one.name}</b><span>{one.line}</span></label>
        {/each}
      </div>
      <div class="gap"><TextField label="What the others call you" hint="Only in this story. Your sign-in name is not shown to them." bind:value={name} /></div>
    </Panel>

    <Panel title="Before you ask to join" icon="shield">
      <ul>
        <li><Icon name="eye" size={19} /><span>Robin can read everything here, also the private parts of whom you play.</span></li>
        <li><Icon name="key" size={19} /><span>What you write goes to the AI that Robin named: <ModelTag model="Harbour Large" who="The story" /> For another one everybody is asked again. After you leave, nobody asks you any more.</span></li>
        <li><Icon name="copy" size={19} /><span>Everyone here can keep a copy of what they can read, and use it with an AI of their own. Whoever joins later may be shown what you wrote.</span></li>
        <li><Icon name="door" size={19} /><span>What is covered or secret is for the suspense. It is not a lock.</span></li>
        <li><Icon name="warning" size={19} /><span>Robin says that some of it is sexual, and that everyone in it is 18 or older.</span></li>
        <li><Icon name="leave" size={19} /><span>You can leave at any time, with one press. If Robin takes you out, you get no copy.</span></li>
      </ul>
      <Notice>{admin}</Notice>
      <div class="ticks">
        <Switch look="box" label="Harbour Large may read what I write here" bind:checked={reads} />
        <Switch look="box" label="I am 18 or older, and so is whom I play" bind:checked={grown} />
      </div>
      <div class="row"><Button look="main" disabled={!who || !name.trim() || !reads || !grown} onclick={() => (asked = true)}>Ask to join</Button><Button href="#list">No, thank you</Button></div>
    </Panel>
  {/if}
</div>

<style>
  .page { display: grid; gap: 18px; max-width: 760px; }
  .mine { display: flex; flex-wrap: wrap; gap: 10px; }
  .mine label { position: relative; display: grid; justify-items: center; align-content: start; width: 146px; padding: 12px 8px; border: 1.5px solid var(--line); border-radius: 7px; text-align: center; cursor: pointer; }
  .mine label:has(:checked) { border-color: var(--acc); outline: 1.5px solid var(--acc); background: var(--soft); }
  .mine label:has(:focus-visible) { outline: 3px solid var(--acc); outline-offset: 2px; }
  .mine input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
  .mine b { margin-top: 7px; font: 700 20px/1.2 var(--head); }
  .mine span:not(:global(.arch)) { color: var(--mut); font-size: 14px; line-height: 1.3; }
  .mine label:has(:checked) span:not(:global(.arch)) { color: var(--ink); }
  .gap { margin-top: 16px; }
  ul { display: grid; gap: 11px; margin-bottom: 14px; }
  li { display: flex; gap: 11px; }
  li > :global(svg) { flex: none; margin-top: 3px; color: var(--mut); }
  .ticks { display: grid; gap: 4px; margin: 14px 0 6px; }
  .row { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
  .wait { display: flex; gap: 20px; padding: 8px 2px; }
  .wait > div { flex: 1; min-width: 0; }
  h2 { margin-bottom: 6px; font-size: 27px; }
  .mut { margin-top: 8px; color: var(--mut); font-size: 15px; }
  @media (max-width: 640px) { .mine { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; } .mine label { width: auto; padding: 10px 4px; } }
</style>
