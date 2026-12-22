<script lang="ts">
  import Button from "../../../src/ui/Button.svelte";
  import Dialog from "../../../src/ui/Dialog.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import type { IconName } from "../../../src/ui/icons";
  import Notice from "../../../src/ui/Notice.svelte";
  import Portrait from "../../../src/ui/Portrait.svelte";
  import Row from "../../../src/ui/Row.svelte";
  import SearchField from "../../../src/ui/SearchField.svelte";
  import Select from "../../../src/ui/Select.svelte";
  import Switch from "../../../src/ui/Switch.svelte";
  import TextArea from "../../../src/ui/TextArea.svelte";
  import { voiceClass } from "../../../src/ui/theme";
  import { toast } from "../../../src/ui/toasts.svelte.ts";
  import { faces } from "./data";

  type Memory = { id: string; group: string; text: string; when: string; knows: string[]; pinned?: boolean; mine?: boolean; from: string; locked?: boolean };
  const people = [
    { id: "wren", ...faces.wren, short: "Wren" }, { id: "ivo", ...faces.ivo, short: "Ivo" },
    { id: "ottoline", ...faces.ottoline, short: "Ottoline" }, { id: "tam", ...faces.tam, short: "Tam" },
  ];
  const groups: { id: string; title: string; icon: IconName }[] = [
    { id: "people", title: "People", icon: "people" }, { id: "between", title: "Between them", icon: "thread" }, { id: "things", title: "Places and things", icon: "place" },
  ];
  const chapters = [
    { when: "Day 1", text: "Mara reached the inn in a storm. There was one room left, and Ivo already had an opinion about it.", knows: ["wren", "ivo", "ottoline", "tam"] },
    { when: "Day 2", text: "The fourth step creaked at midnight. Ivo found the door at the top of the stairs open and told nobody but Mara.", knows: ["ivo"] },
    { when: "Day 3, morning", text: "Ottoline came to collect a debt and stayed for breakfast. Tam cut his hand on the cellar window.", knows: ["wren", "ottoline", "tam"] },
  ];
  let memories = $state<Memory[]>([
    { id: "a", group: "people", text: "Tam’s left hand is cut. He says it was the cellar window.", when: "Day 3", knows: ["wren", "ottoline", "tam"], from: "“It’s nothing,” Tam says, and puts the hand behind his back." },
    { id: "b", group: "people", text: "Wren cannot be lied to while she wears the charm.", when: "Day 1", knows: ["wren", "ivo"], pinned: true, from: "The charm at her throat glows, once, like a coal being breathed on." },
    { id: "c", group: "people", text: "Mara left the coast because of a letter. She has not said what was in it.", when: "Day 2", knows: ["ivo"], mine: true, from: "“A letter,” you say. “It was enough.”" },
    { id: "d", group: "between", text: "Ivo promised Mara to say nothing about the open door.", when: "Day 2", knows: ["ivo"], pinned: true, from: "“You have my silence,” says Ivo. “It is the only thing I own.”" },
    { id: "e", group: "between", text: "Ottoline trusts Wren again, a little.", when: "Day 3", knows: ["wren", "ottoline"], from: "She counts the coins once instead of twice." },
    { id: "f", group: "things", text: "The brass key opens the room that is not on the plan.", when: "Day 2", knows: ["ivo"], from: "The key turns before you have finished deciding." },
    { id: "g", group: "things", text: "The cellar window is broken from the inside.", when: "Day 3", knows: ["tam"], from: "The glass lies out in the snow." },
  ]);
  let who = $state<string>();
  let query = $state("");
  let deleting = $state<Memory>();
  let asking = $state(false);
  let news = $state(true);
  let unread = $state(true);
  let reader = $state("quill");
  const person = $derived(people.find((one) => one.id === who));
  const shown = $derived(memories.filter((one) => (!who || one.knows.includes(who)) && one.text.toLowerCase().includes(query.trim().toLowerCase())));
  const told = $derived(chapters.filter((one) => (!who || one.knows.includes(who)) && one.text.toLowerCase().includes(query.trim().toLowerCase())));
  const grouped = $derived(groups.map((group) => ({ ...group, inside: shown.filter((one) => one.group === group.id) })));
  const faceOf = (id: string) => people.find((one) => one.id === id)!;
</script>

{#snippet knowers(ids: string[])}
  {#if ids.length === people.length}<small class="all">Everyone</small>{:else}<span class="heads" title={ids.map((id) => faceOf(id).short).join(", ")}>{#each ids as id (id)}<Portrait {...faceOf(id)} size="tiny" />{/each}</span>{/if}
{/snippet}

<div class="page">
  <a class="back" href="#list"><Icon name="back" size={18} />Back to the story</a>
  <h1>What is remembered</h1>

  <div class="doors" role="group" aria-label="Who remembers">
    <button type="button" aria-pressed={!who} onclick={() => (who = undefined)}><span class="allarch"><Icon name="people" size={30} /></span>Everything</button>
    {#each people as one (one.id)}
      <button type="button" class={voiceClass(one.accent)} aria-pressed={who === one.id} onclick={() => (who = one.id)}><Portrait {...one} size="large" />{one.short}</button>
    {/each}
  </div>
  <p class="lead">{#if person}This is what {person.short} knows, and all {person.short} is ever told. The rest they never saw or heard about.{:else}The faces beside each one show who knows it. Choose one to see the story from where they stand.{/if}</p>
  <div class="search"><SearchField label="Search memories" bind:value={query} /></div>

  {#if news && !who && !query}
    <section class="news">
      <header><h2>New since last time</h2><button type="button" onclick={() => (news = false)}>All fine</button></header>
      <ul>
        <li><b>Added</b><span>The cellar window is broken from the inside.</span><Button small icon="undo" onclick={() => { memories = memories.filter((one) => one.id !== "g"); toast("Taken out again"); }}>Undo</Button></li>
        <li><b>Changed</b><span>Ottoline trusts Wren <del>not at all</del> <ins>again, a little</ins>.</span><Button small icon="undo" onclick={() => toast("Back to how it was")}>Undo</Button></li>
      </ul>
    </section>
  {/if}
  {#if unread && !who && !query}
    <div class="gap"><Notice look="warning" title="One part could not be read">Messages 61 to 90, on day 2. Nothing in them is lost, only not remembered. <span class="do"><Button small onclick={() => { unread = false; toast("Read. 3 new memories."); }}>Read it again</Button></span></Notice></div>
  {/if}

  {#if told.length}
    <section>
      <h2>The story so far</h2>
      <ol class="line">
        {#each told as chapter (chapter.when)}
          <li><div class="when">{chapter.when}</div><p>{chapter.text}</p>{#if !who}{@render knowers(chapter.knows)}{/if}</li>
        {/each}
      </ol>
    </section>
  {/if}

  {#each grouped as group (group.id)}
    {#if group.inside.length}
      <section>
        <h2>{group.title}</h2>
        {#each group.inside as memory (memory.id)}
          <Row title={memory.text} line="{memory.when}{memory.pinned ? ', always told' : ''}{memory.mine ? ', in your words' : ''}" icon={memory.pinned ? "pin" : group.icon}>
            {#snippet end()}{#if !who}{@render knowers(memory.knows)}{/if}{/snippet}
            <div class="edit">
              <TextArea label="What is remembered" rows={2} bind:value={memory.text} oninput={() => (memory.mine = true)} />
              <blockquote>{memory.from}<button type="button" onclick={() => toast("Goes to that message")}>Where it happened</button></blockquote>
              <fieldset>
                <legend>Who knows it</legend>
                {#each people as one (one.id)}
                  <button type="button" class={["know", voiceClass(one.accent)]} aria-pressed={memory.knows.includes(one.id)} onclick={() => (memory.knows = memory.knows.includes(one.id) ? memory.knows.filter((id) => id !== one.id) : [...memory.knows, one.id])}>
                    <Portrait {...one} size="small" />{one.short}{#if memory.knows.includes(one.id)}<Icon name="done" size={15} />{/if}
                  </button>
                {/each}
              </fieldset>
              <Switch label="Always tell them" hint="Otherwise it comes up when it fits the moment." bind:checked={() => memory.pinned ?? false, (on) => (memory.pinned = on)} />
              <Switch label="Leave it as it is" hint="The AI never changes it. What you write yourself is always left alone." bind:checked={() => memory.locked ?? memory.mine ?? false, (on) => (memory.locked = on)} />
              <div><Button small icon="remove" onclick={() => { deleting = memory; asking = true; }}>Delete</Button></div>
            </div>
          </Row>
        {/each}
      </section>
    {/if}
  {/each}
  {#if !shown.length && !told.length}<p class="none">{person?.short ?? "Nobody"} remembers nothing like that.</p>{/if}

  <div class="gap"><Button icon="add" onclick={() => toast("Opens an empty one at the top")}>Write one yourself</Button></div>
  <section class="who">
    <h2>Who does the remembering</h2>
    <Select label="Read by" bind:value={reader} options={[{ value: "quill", label: "Quill 70B, the same as the story" }, { value: "lantern", label: "Lantern 12B, on this computer" }]} hint="After every 30 messages or so, while InnKeeper is open." />
    <Button onclick={() => toast("Reading the last 14 messages")}>Remember now</Button>
  </section>
</div>

<Dialog bind:open={asking} title="Delete this memory?">
  <p><b>{deleting?.text}</b></p>
  <p class="gap">The message it came from is still in the story, so it can come up again. Hide that message too, and no AI is ever told about it.</p>
  {#snippet actions()}
    <Button onclick={() => (asking = false)}>Cancel</Button>
    <Button onclick={() => { memories = memories.filter((one) => one !== deleting); asking = false; toast("Memory deleted"); }}>Only the memory</Button>
    <Button look="main" onclick={() => { memories = memories.filter((one) => one !== deleting); asking = false; toast("Memory deleted, message hidden"); }}>Hide the message too</Button>
  {/snippet}
</Dialog>

<style>
  .page { max-width: 820px; }
  .back { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; color: var(--ink); font-weight: 600; text-decoration: none; }
  .doors { display: flex; gap: 14px; margin: 18px -4px 8px; padding: 4px; overflow-x: auto; scrollbar-width: none; }
  .doors button { display: grid; flex: none; justify-items: center; gap: 5px; min-width: 60px; font-weight: 600; font-size: 15px; }
  .doors button[aria-pressed="false"] :global(.arch), .doors button[aria-pressed="false"] .allarch { filter: saturate(0.5) brightness(0.72); }
  .doors button[aria-pressed="true"] { color: var(--voice, var(--acc)); text-decoration: underline 3px; text-underline-offset: 6px; }
  .doors button:hover :global(.arch) { filter: none; }
  .allarch { display: grid; place-items: center; width: 84px; height: 98px; border-bottom: 4px solid var(--acc); border-radius: 99px 99px 4px 4px; background: var(--wine); color: var(--lamplight); }
  .lead { max-width: 60ch; margin: 10px 0 16px; color: var(--mut); }
  .search { max-width: 420px; }
  section { padding-top: 32px; }
  h2 { margin-bottom: 6px; }
  .gap { margin-top: 18px; }
  .do { display: block; margin-top: 8px; }
  .news { margin-top: 20px; padding: 14px 18px; border-radius: 8px; background: var(--panel); }
  .news header { display: flex; align-items: center; justify-content: space-between; }
  .news header button { min-height: 44px; color: var(--acc); font-weight: 600; text-decoration: underline; text-underline-offset: 3px; }
  .news li { display: grid; grid-template-columns: 74px minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 8px 0; border-top: 1px solid var(--line); }
  .news li > b { color: var(--mut); font-size: 14px; }
  del { color: var(--mut); }
  ins { background: var(--mark); color: var(--onmark); text-decoration: none; }
  .line { margin-top: 10px; border-left: 2px solid var(--brass); }
  .line li { position: relative; display: grid; grid-template-columns: 112px minmax(0, 1fr) auto; gap: 14px; padding: 10px 4px 10px 20px; }
  .line li::before { content: ""; position: absolute; top: 17px; left: -6px; width: 10px; height: 10px; border-radius: 50%; background: var(--brass); }
  .when { color: var(--mut); font-size: 14px; font-weight: 600; line-height: 1.7; }
  .heads { display: flex; }
  .all { color: var(--mut); font-size: 14px; }
  .edit { display: grid; gap: 16px; }
  blockquote { padding-left: 14px; border-left: 3px solid var(--line); color: var(--mut); font-style: italic; }
  blockquote button { display: block; min-height: 32px; color: var(--acc); font-style: normal; font-weight: 600; font-size: 14px; text-decoration: underline; }
  legend { margin-bottom: 8px; font-weight: 600; }
  fieldset { display: flex; flex-wrap: wrap; gap: 8px; }
  .know { display: flex; align-items: center; gap: 8px; min-height: 52px; padding: 3px 12px 3px 5px; border: 1.5px solid var(--edge); border-radius: var(--r); font-weight: 600; }
  .know[aria-pressed="true"] { border-color: var(--voice); background: var(--panel); }
  .know[aria-pressed="false"] { color: var(--mut); }
  .know[aria-pressed="false"] :global(.arch) { filter: grayscale(1) brightness(0.7); }
  .who { display: grid; justify-items: start; gap: 12px; }
  .none { padding: 40px 0; color: var(--mut); }
  @media (max-width: 640px) {
    .allarch { width: 60px; height: 70px; }
    .doors { gap: 10px; justify-content: space-between; }
    .doors button { font-size: 14px; }
    .line li { grid-template-columns: minmax(0, 1fr) auto; gap: 2px 10px; }
    .line p { grid-column: 1; }
    .when { grid-column: 1 / -1; }
    .news li { grid-template-columns: minmax(0, 1fr) auto; }
    .news li > b { grid-column: 1 / -1; margin-bottom: -10px; }
    blockquote button { min-height: 44px; }
  }
</style>
