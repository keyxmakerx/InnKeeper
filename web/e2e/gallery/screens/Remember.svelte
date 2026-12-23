<script lang="ts">
  import Button from "../../../src/ui/Button.svelte";
  import Fold from "../../../src/ui/Fold.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import { memoriesFor, type MemoryChange, memoryKinds, type MemoryKindName, type MemoryView } from "../../../src/ui/memory";
  import MemoryNews from "../../../src/ui/MemoryNews.svelte";
  import NotSure from "../../../src/ui/NotSure.svelte";
  import Notice from "../../../src/ui/Notice.svelte";
  import Remembered from "../../../src/ui/Remembered.svelte";
  import SearchField from "../../../src/ui/SearchField.svelte";
  import Select from "../../../src/ui/Select.svelte";
  import StorySoFar from "../../../src/ui/StorySoFar.svelte";
  import { toast } from "../../../src/ui/toasts.svelte.ts";
  import WhoseEyes from "../../../src/ui/WhoseEyes.svelte";
  import WriteMemory from "../../../src/ui/WriteMemory.svelte";
  import WrittenHistory from "../../../src/ui/WrittenHistory.svelte";
  import { faces } from "./data";
  import { scribed } from "./scribed";

  /** With what the Scribe did and was not sure about, and nothing else that waits. */
  let { scribe = false }: { scribe?: boolean } = $props();
  let written = $state(scribed);
  let asks = $state([
    { id: "same", ask: "Do these say the same thing?", texts: [{ label: "The room upstairs", text: "Somebody opened the door at the top of the stairs." }, { label: "The room upstairs", text: "Ivo has seen the room upstairs from the inside." }], yes: "Make them one", no: "They are two things" },
    { id: "page", ask: "Change “Profile” of Tam in this story?", texts: [{ label: "Now", text: "Quick hands. Whistles when he is nervous." }, { label: "The Scribe would write", text: "Quick hands. Whistles when he is nervous. Has a scar on his left hand.", before: "Quick hands. Whistles when he is nervous." }], yes: "Take it", no: "No" },
  ]);
  const answered = (id: string, yes: boolean) => { asks = asks.filter((one) => one.id !== id); toast(yes ? "Done" : "It won’t ask again"); };

  const people = [
    { id: "wren", ...faces.wren, name: "Wren" }, { id: "ivo", ...faces.ivo, name: "Ivo" },
    { id: "ottoline", ...faces.ottoline }, { id: "tam", ...faces.tam },
  ];
  const kinds = (Object.keys(memoryKinds) as MemoryKindName[]).filter((kind) => kind !== "summary");
  const chapters = [
    { id: "1", when: "Day 1", text: "Mara reached the inn in a storm. There was one room left, and Ivo already had an opinion about it.", knows: ["wren", "ivo", "ottoline", "tam"] },
    { id: "2", when: "Day 2", text: "The fourth step creaked at midnight. Ivo found the door at the top of the stairs open and told nobody but Mara.", knows: ["ivo"] },
    { id: "3", when: "Day 3, morning", text: "Ottoline came to collect a debt and stayed for breakfast. Tam cut his hand on the cellar window.", knows: ["wren", "ottoline", "tam"] },
  ];
  const from = (words: string) => [{ message: "m", words }];
  let memories = $state<MemoryView[]>([
    { id: "a", kind: "person", title: "Tam’s hand", text: "Tam’s left hand is cut. He says it was the cellar window.", when: "Day 3", knows: ["wren", "ottoline", "tam"], claimed: ["ivo"], sources: from("“It’s nothing,” Tam says, and puts the hand behind his back.") },
    { id: "b", kind: "person", title: "Wren’s charm", text: "Wren cannot be lied to while she wears the charm.", when: "Day 1", knows: ["wren", "ivo"], pinned: true, locked: true, held: [{ id: "h", text: "Wren cannot be lied to while she wears the charm, or sleeps." }], sources: from("The charm at her throat glows, once, like a coal being breathed on.") },
    { id: "c", kind: "person", title: "Why Mara left", text: "Mara left the coast because of a letter. She has not said what was in it.", when: "Day 2", knows: ["ivo"], mine: true, sources: from("“A letter,” you say. “It was enough.”") },
    { id: "d", kind: "relationship", title: "The open door", text: "Ivo promised Mara to say nothing about the open door.", when: "Day 2", knows: ["ivo"], pinned: true, sources: from("“You have my silence,” says Ivo. “It is the only thing I own.”") },
    { id: "e", kind: "relationship", title: "Ottoline and Wren", text: "Ottoline trusts Wren again, a little.", when: "Day 3", knows: ["wren", "ottoline"], versions: [{ id: "1", text: "Ottoline does not trust Wren." }, { id: "2", text: "Ottoline trusts Wren again, a little." }], from: 30 },
    { id: "f", kind: "place", title: "Cellar window", text: "The cellar window is broken from the inside.", when: "Day 3", knows: ["tam"], doubtful: true, sources: from("The glass lies out in the snow.") },
    { id: "g", kind: "item", title: "Brass key", text: "The brass key opens the room that is not on the plan.", when: "Day 2", knows: ["ivo"], withheld: true, sources: from("The key turns before you have finished deciding.") },
  ]);
  let who = $state<string>();
  let words = $state("");
  let writing = $state(false);
  let news = $state([
    { id: "f", text: "The cellar window is broken from the inside." },
    { id: "e", text: "Ottoline trusts Wren again, a little.", before: "Ottoline does not trust Wren." },
  ]);
  let unread = $state(true);
  let reader = $state("quill");
  const person = $derived(people.find((one) => one.id === who));
  const shown = $derived(memoriesFor(memories, { who, words }));
  const told = $derived(memoriesFor(chapters, { who, words }));
  const grouped = $derived(kinds.map((kind) => ({ kind, inside: shown.filter((one) => one.kind === kind) })));

  /** What the engine does in the app. */
  function change(memory: MemoryView, what: MemoryChange) {
    if (what.type === "remove") {
      memories = memories.filter((one) => one.id !== memory.id);
      toast(what.hide ? "Memory deleted, message hidden" : "Memory deleted");
    } else if (what.type === "edit") Object.assign(memory, { title: what.title, text: what.text, mine: true });
    else if (what.type === "pin") memory.pinned = what.pinned;
    else if (what.type === "lock") memory.locked = what.locked;
    else if (what.type === "tell") {
      memory.claimed = memory.claimed?.filter((id) => id !== what.who);
      memory.knows = [...memory.knows.filter((id) => id !== what.who), ...(what.knows ? [what.who] : [])];
    } else if (what.type === "held") {
      if (what.accept) memory.text = memory.held?.find(({ id }) => id === what.change)?.text ?? memory.text;
      memory.held = memory.held?.filter(({ id }) => id !== what.change);
    } else if (what.type === "undo") {
      memory.versions = memory.versions?.map((one) => (one.id === what.version ? { ...one, undone: what.undone } : one));
      memory.text = memory.versions?.findLast(({ undone }) => !undone)?.text ?? memory.text;
    } else if (what.type === "read-again") {
      memory.doubtful = memory.withheld = false;
      toast("Read again");
    } else toast("Goes to that message");
  }
  function undo(id: string) {
    const memory = memories.find((one) => one.id === id);
    news = news.filter((one) => one.id !== id);
    if (memory?.versions) change(memory, { type: "undo", version: "2", undone: true });
    else memories = memories.filter((one) => one.id !== id);
    toast("Undone");
  }
</script>

<div class="page">
  <a class="back" href="#list"><Icon name="back" size={18} />Back to the story</a>
  <h1>What is remembered</h1>

  <div class="doors"><WhoseEyes label="Who remembers" all="Everything" {people} value={who} onchange={(id) => (who = id)} /></div>
  <p class="lead">{#if person}This is what {person.name} knows, and all {person.name} is ever told. The rest they never saw or heard about.{:else}The faces beside each one show who knows it. Choose one to see the story from where they stand.{/if}</p>
  <div class="search"><SearchField label="Search memories" bind:value={words} /></div>

  {#if !scribe && news.length && !who && !words}
    <div class="gap"><MemoryNews items={news} onundo={undo} ondone={() => (news = [])} /></div>
  {/if}
  {#if !scribe && unread && !who && !words}
    <div class="gap"><Notice look="warning" title="One part could not be read">Messages 61 to 90, on day 2. Nothing in them is lost, only not remembered. <span class="do"><Button small onclick={() => { unread = false; toast("Read. 3 new memories."); }}>Read it again</Button></span></Notice></div>
  {/if}

  {#if scribe && !who && !words}
    <div class="gap"><NotSure items={asks} onanswer={answered} onleave={() => { asks = []; toast("Left as they are"); }} /></div>
  {/if}
  {#if told.length}
    <section>
      <h2>The story so far</h2>
      <StorySoFar parts={told} {people} faceless={!!who} />
    </section>
  {/if}
  {#each grouped as { kind, inside } (kind)}
    {#if inside.length}
      <section>
        <h2>{memoryKinds[kind].group}</h2>
        {#each inside as memory (memory.id)}
          <Remembered {memory} {people} faceless={!!who} onchange={(what) => change(memory, what)} />
        {/each}
      </section>
    {/if}
  {/each}
  {#if !shown.length && !told.length}<p class="none">{person?.name ?? "Nobody"} remembers nothing like that.</p>{/if}

  <div class="gap"><Button icon="add" onclick={() => (writing = true)}>Write one yourself</Button></div>
  {#if scribe}
    <section>
      <Fold title="Everything the Scribe changed" level={2} count={written.length}>
        <WrittenHistory items={written} onundo={(id, undone) => (written = written.map((one) => (one.id === id ? { ...one, undone } : one)))} />
      </Fold>
    </section>
  {/if}
  <section class="who">
    <h2>Who does the remembering</h2>
    <Select label="Read by" bind:value={reader} options={[{ value: "quill", label: "Quill 70B, the same as the story" }, { value: "lantern", label: "Lantern 12B, on this computer" }]} hint="After every 30 messages or so, while InnKeeper is open." />
    <Button onclick={() => toast("Reading the last 14 messages")}>Remember now</Button>
  </section>
</div>

<WriteMemory bind:open={writing} {people} onkeep={(memory) => { memories.push({ ...memory, id: crypto.randomUUID(), mine: true }); toast("It will be remembered"); }} />

<style>
  .page { max-width: 820px; }
  .back { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; color: var(--ink); font-weight: 600; text-decoration: none; }
  .doors { margin: 18px 0 8px; }
  .lead { max-width: 60ch; margin: 10px 0 16px; color: var(--mut); }
  .search { max-width: 420px; }
  section { padding-top: 32px; }
  h2 { margin-bottom: 6px; }
  .gap { margin-top: 18px; }
  .do { display: block; margin-top: 8px; }
  .who { display: grid; justify-items: start; gap: 12px; }
  .none { padding: 40px 0; color: var(--mut); }
</style>
