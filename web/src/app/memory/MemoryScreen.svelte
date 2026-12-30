<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import type { MemoryUse } from "../../protocol/MemoryUse";
  import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
  import Button from "../../ui/Button.svelte";
  import { memoriesFor, type MemoryChange, memoryKinds, type MemoryKindName } from "../../ui/memory";
  import Dialog from "../../ui/Dialog.svelte";
  import Fold from "../../ui/Fold.svelte";
  import MemoryNews from "../../ui/MemoryNews.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Remembered from "../../ui/Remembered.svelte";
  import Row from "../../ui/Row.svelte";
  import SearchField from "../../ui/SearchField.svelte";
  import Select from "../../ui/Select.svelte";
  import Slider from "../../ui/Slider.svelte";
  import StorySoFar from "../../ui/StorySoFar.svelte";
  import Switch from "../../ui/Switch.svelte";
  import type { Accent } from "../../ui/theme";
  import { toast } from "../../ui/toasts.svelte";
  import WhoseEyes from "../../ui/WhoseEyes.svelte";
  import WriteMemory from "../../ui/WriteMemory.svelte";
  import WrittenHistory from "../../ui/WrittenHistory.svelte";
  import { SCRIBE } from "../ai/jobs";
  import { type Choice, permits, sameModel } from "../ai/mine.svelte";
  import { modelKey } from "../chat/models";
  import type { Story } from "../chat/story.svelte";
  import type { Keeping } from "./keeping";
  import { MemoryPage, type Shown, undoNews } from "./view";

  type Props = {
    memory: Keeping;
    story: Story;
    saved: SavedRoleplay;
    /** Every character of the story, on stage or not. */
    people: readonly { id: string; name: string; src?: string; accent?: Accent }[];
    models: readonly Choice[];
    /** The model that the user picked for this work in all stories, if they did. */
    usual?: string | undefined;
    /** Goes to a message in the story. */
    onopen: (message: string) => void;
  };
  let { memory, story, saved, people, models, usual, onopen }: Props = $props();

  /** The limits of the shared `RoleplayLimits`. */
  const [LEAST_READ, MOST_READ] = [10, 100];
  /** So many at a time, or a long story would make the page slow. */
  const AT_A_TIME = 100;
  /** Tokens for one press of a button that are worth a word beforehand. */
  const A_LOT = 20_000;
  const SAME = "";
  const kinds = (Object.keys(memoryKinds) as MemoryKindName[]).filter((kind) => kind !== "summary");

  let chosen = $state<string>();
  let words = $state("");
  let writing = $state(false);
  let dropping = $state(false);
  let chapter = $state<string>();

  const who = $derived(people.some(({ id }) => id === chosen) ? chosen : undefined);
  const person = $derived(people.find(({ id }) => id === who));
  const page = $derived(
    new MemoryPage({
      memories: memory.shown(),
      branch: story.branch,
      cast: people.map(({ id }) => id),
      personas: saved.personas.map(({ id }) => id),
    }),
  );

  // Typing gives a change with every key. It is saved once they pause.
  type Typed = { line: Shown; title: string; text: string };
  let typed = $state.raw<Readonly<Record<string, Typed>>>({});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const withTyped = <Line extends Shown>(lines: Line[]): Line[] =>
    lines.map((line) => {
      const now = typed[line.id];
      return now ? { ...line, title: now.title, text: now.text } : line;
    });

  async function act(line: Shown, what: MemoryChange): Promise<boolean> {
    const action = page.actionFor(line, what);
    return action !== undefined && (await memory.act(action));
  }

  /** False if something the user wrote could not be saved. It then stays on screen. */
  async function saveTyped(): Promise<boolean> {
    clearTimeout(timer);
    timer = undefined;
    const waiting = Object.entries(typed);
    let all = true;
    for (const [id, now] of waiting) {
      const { line, title, text } = now;
      // They are about to write something else, and deleting has its own button.
      if (!text.trim()) continue;
      if (!(await act(line, { type: "edit", title, text }))) all = false;
      else if (typed[id] === now) typed = without(typed, id);
    }
    return all;
  }
  const without = (all: typeof typed, id: string) =>
    Object.fromEntries(Object.entries(all).filter(([one]) => one !== id));
  onDestroy(() => {
    if (timer !== undefined) void saveTyped();
  });

  const found = $derived(memoriesFor(withTyped(page.facts(who)), { words }));
  const chapters = $derived(memoriesFor(withTyped(page.story(who)), { words }));
  const undone = $derived(who ? [] : memoriesFor(page.undone(), { words }));
  // Another person or search begins at the newest again.
  let shown = $derived((void who, void words, AT_A_TIME));
  const listed = $derived([...found, ...undone]);
  const drawn = $derived(new Set(page.newest(listed, shown, ({ id }) => id in typed)));
  let end = $state<HTMLElement>();
  async function more() {
    shown += AT_A_TIME;
    await tick();
    // The button is gone with the last ones, and the keyboard needs a place to stand.
    end?.focus();
  }
  const outliving = $derived(who ? [] : page.outliving());
  const news = $derived(who || words ? [] : page.news(saved.memory.seen));
  const history = $derived(who ? [] : page.written());
  const skipped = $derived(who || words ? [] : memory.skipped());
  /** To the next thousand, because it is only an estimate. */
  const costs = $derived(Math.ceil(memory.lookCosts() / 1000) * 1000);
  const isInDoubt = $derived(
    memory.shown().some(({ versions }) => versions.some((one) => !one.undone && (one.doubtful || one.withheld))),
  );
  const open = $derived(chapters.find(({ id }) => id === chapter));
  const empty = $derived(!found.length && !chapters.length && !undone.length);
  const nothing = $derived(memory.shown().length === 0);

  const set = (change: Partial<MemoryUse>) =>
    story.trySave([], (now) => ({ ...now, memory: { ...now.memory, ...change } }));
  const many = (count: number, what: string) => `${count.toLocaleString()} ${what}${count === 1 ? "" : "s"}`;
  const looked = () => set({ seen: page.readTo() });
  // There is no last time yet, or it was in another version of the story.
  let first = true;
  $effect(() => {
    if (!first || page.readTo() === null) return;
    first = false;
    const { seen } = untrack(() => saved.memory);
    const known = untrack(() => story.branch).some(({ id }) => id === seen);
    if (!known) void looked();
  });

  async function change(line: Shown, what: MemoryChange) {
    if (what.type === "open") return onopen(what.message);
    if (what.type === "edit") {
      const { title, text } = what;
      typed = { ...typed, [line.id]: { line, title, text } };
      clearTimeout(timer);
      timer = setTimeout(() => void saveTyped(), 800);
      return;
    }
    // What was typed belongs to the wording that is changed now. If it is about
    // to be deleted, there is nothing to keep.
    if (what.type === "remove") typed = without(typed, line.id);
    else if (!(await saveTyped())) return;
    const now = [...page.facts(who), ...page.story(who), ...page.undone()];
    if (!(await act(now.find(({ id }) => id === line.id) ?? line, what))) return;
    if (what.type === "remove") await removed(line, what.hide);
  }

  async function removed(line: Shown, hide: boolean) {
    const done = line.shared ? "Taken back. The rest of this memory stays" : "Memory deleted";
    const messages = hide ? (line.sources ?? []) : [];
    let hidden = true;
    for (const { message } of messages) hidden = (await story.hide(message, true)) && hidden;
    if (!hidden) toast(`${done}, but not every message could be hidden`);
    else if (messages.length > 0) {
      toast(`${done}, ${messages.length > 1 ? "messages" : "message"} hidden`);
    } else toast(done);
  }

  async function undo(id: string, undone = true) {
    if (await memory.act(undoNews(id, undone))) toast(undone ? "Taken back" : "It counts again");
  }

  async function read() {
    const before = memory.shown().length;
    await memory.remember();
    // Then the page says why.
    if (memory.asking || memory.problem) return;
    const added = memory.shown().length - before;
    if (added > 0) toast(added === 1 ? "One new memory" : `${added} new memories`);
    else if (memory.skipped().length > 0) toast("Nothing new, and a part is still missing");
    else toast("Up to date");
  }

  /** Counting takes a moment in a long story, so only while the line is there. */
  const old = $derived(who || words ? undefined : memory.oldPart());
  async function readOld() {
    if (await set({ skips_imported: false })) await read();
  }

  async function drop() {
    dropping = false;
    if (await memory.dropDamaged()) toast("Deleted");
  }

  async function keep(own: { kind: MemoryKindName; title: string; text: string; knows: string[] }) {
    const { kind, title, text, knows } = own;
    const said = `${title} ${text}`.toLowerCase();
    const about = people.filter(({ name }) => said.includes(name.toLowerCase()));
    const wording = {
      title,
      text,
      about: [...about.map(({ name }) => name), ...(title ? [title] : [])],
      pieces: about.map(({ id }) => id),
      keywords: [],
      // The user wrote it, so whoever they play knows it.
      known_by: { only: [...knows, saved.playing] },
    };
    if (await memory.act({ type: "write", kind, wording })) toast("It will be remembered");
  }

  const isGone = $derived(
    !!saved.background_model && !models.some(({ ref }) => sameModel(ref, saved.background_model!)),
  );
  const readers = $derived([
    { value: SAME, label: usual ? `Your usual one: ${usual}` : "The same as the story" },
    ...models.map((one) => ({
      value: modelKey(one.ref),
      label: `${one.name}, through ${one.service}${permits(one)}`,
    })),
    ...(isGone ? [{ value: modelKey(saved.background_model!), label: "Not there any more" }] : []),
  ]);
  const reader = $derived(saved.background_model ? modelKey(saved.background_model) : SAME);
  function setReader(key: string | undefined) {
    if (key === reader) return;
    const model = models.find(({ ref }) => modelKey(ref) === key)?.ref ?? null;
    void story.trySave([], (now) => ({ ...now, background_model: model }));
  }

  // A slider passes many numbers on its way.
  let every = $state(untrack(() => saved.memory.every));
  let sliding: ReturnType<typeof setTimeout> | undefined;
  function saveEvery() {
    clearTimeout(sliding);
    sliding = undefined;
    void set({ every });
  }
  $effect(() => {
    if (every === saved.memory.every) return;
    clearTimeout(sliding);
    sliding = setTimeout(saveEvery, 400);
  });
  onDestroy(() => {
    if (sliding !== undefined) saveEvery();
  });
</script>

<!-- What the open story remembers, who knows it, and how it is kept. The dialog around it has the title. -->
<div class="page">
  {#if people.length}
    <div class="doors">
      <WhoseEyes label="Who remembers" all="Everything" {people} value={who} onchange={(id) => (chosen = id)} />
    </div>
  {/if}
  <p class="lead">
    {#if person}
      This is what {person.name} knows, and all {person.name} is ever told. The rest they never saw
      or heard about.
    {:else}
      The faces beside each one show who knows it. Choose one to see the story from where they
      stand.
    {/if}
  </p>
  {#if !nothing}
    <div class="search"><SearchField label="Search memories" bind:value={words} /></div>
  {/if}

  {#if memory.waits}
    <div class="gap">
      <Notice look="warning" title="{SCRIBE} is waiting">
        {memory.waits} Nothing goes to another by itself. You can pick one below.
      </Notice>
    </div>
  {/if}
  {#if memory.problem}
    <div class="gap"><Notice look="problem">{memory.problem}</Notice></div>
  {/if}
  {#if memory.unreadable.damaged + memory.unreadable.others > 0}
    <div class="gap">
      <Notice look="warning" title="Some of what was remembered cannot be read">
        It was left as it is. As long as that is so, some characters may not be told new things, or
        you are asked who knows them.
        {#if memory.unreadable.others}
          If InnKeeper was just updated, loading this page again may help.
        {/if}
        {#if memory.unreadable.damaged}
          <span class="do">
            <Button small icon="remove" onclick={() => (dropping = true)}>Delete what cannot be read</Button>
          </span>
        {/if}
      </Notice>
    </div>
  {/if}
  {#if memory.asking}
    <div class="gap">
      <Notice title="May this AI service read the story?">
        <strong>{memory.asking.name}</strong> would do the remembering. It is run by
        <strong>{memory.asking.service}</strong>, and whoever runs it can read what it is sent.
        Nothing has been sent yet.
        <span class="do">
          <Button small look="main" onclick={() => memory.allow()}>Allow for this story</Button>
        </span>
      </Notice>
    </div>
  {/if}
  {#if news.length}
    <div class="gap"><MemoryNews items={news} onundo={(id) => undo(id)} ondone={looked} /></div>
  {/if}
  {#if old}
    <div class="gap">
      <Notice title="Memory begins after the chat you brought in">
        Reading its {many(old.messages, "message")} too takes about {many(old.requests, "request")} and
        {old.tokens.toLocaleString()} tokens. It goes on whenever this story is open, until all is read.
        <span class="do">
          <Button small busy={memory.reading} onclick={readOld}>Read the old part too</Button>
        </span>
      </Notice>
    </div>
  {/if}
  {#if outliving.length && !words}
    <div class="gap">
      <Notice title="Kept, although a message is hidden">
        You pinned, locked, changed or wrote these yourself, so they are still told. Delete one if it
        should go too.
        <ul>
          {#each outliving as line (line.id)}
            <li>
              {line.text}
              <Button
                small
                aria-label="Delete: {line.text}"
                onclick={() => change(line, { type: "remove", hide: false })}>Delete</Button
              >
            </li>
          {/each}
        </ul>
      </Notice>
    </div>
  {/if}

  {#if chapters.length}
    <section>
      <h3>{memoryKinds.summary.group}</h3>
      <StorySoFar
        parts={chapters}
        {people}
        faceless={!!who}
        onopen={(id) => (chapter = id === chapter ? undefined : id)}
      />
      {#if open}
        {#key open.id}
          <div class="gap">
            <Remembered
              memory={open}
              {people}
              faceless={!!who}
              onchange={(what) => change(open, what)}
              bind:open={() => true, (stays) => stays || (chapter = undefined)}
            />
          </div>
        {/key}
      {/if}
    </section>
  {/if}
  {#each kinds as kind (kind)}
    {@render group(memoryKinds[kind].group, found.filter((one) => one.kind === kind && drawn.has(one)))}
  {/each}
  {@render group("Taken back", undone.filter((one) => drawn.has(one)))}
  {#if drawn.size < listed.length}
    <div class="gap" role="status">
      <p class="none">
        These are the newest, and all that you pinned or wrote: {drawn.size} of {listed.length}. A
        search looks through all of them.
      </p>
      <Button onclick={more}>Show more</Button>
    </div>
  {:else if shown > AT_A_TIME}
    <p class="none" bind:this={end} tabindex="-1">That is all of them.</p>
  {/if}

  {#if nothing}
    <p class="none">
      Nothing is remembered yet. {saved.memory.on
        ? "It begins by itself once the story is a little longer."
        : "Remembering is switched off below."}
    </p>
    {@render look()}
  {:else if empty}
    <p class="none">
      {person?.name ?? "Nobody"} remembers {words ? "nothing like that" : "nothing yet"}.
    </p>
  {/if}

  <div class="gap"><Button icon="add" onclick={() => (writing = true)}>Write one yourself</Button></div>
  {#if saved.elsewhere.length > 0}
    <p class="none">
      The group is at several places. What you write yourself counts at every one of them. What
      happens at one is told only there until they meet.
    </p>
  {/if}

  {#if history.length}
    <section>
      <Fold title="Everything the Scribe changed" level={2} count={history.length}>
        <WrittenHistory items={history} onundo={undo} />
      </Fold>
    </section>
  {/if}

  <section class="who">
    <h3>Who does the remembering</h3>
    <Switch
      label="Remember by itself"
      hint="Switched off, nothing new is read. What is here is still told."
      bind:checked={() => saved.memory.on, (on) => void set({ on })}
    />
    <Select
      label="Read by"
      options={readers}
      hint="It also keeps the Ledger. A small model on your own computer may do both badly."
      bind:value={() => reader, setReader}
    />
    <Slider
      label="Messages read at once"
      min={LEAST_READ}
      max={MOST_READ}
      step={5}
      hint="Each time is one more AI request, while InnKeeper is open. When messages are short, it waits for up to twice as many."
      bind:value={every}
    />
    <Switch
      label="Also find old messages by their meaning"
      hint="For stories in English. Each device downloads 20 MB for it once, and nothing of the story leaves it."
      bind:checked={() => saved.memory.by_meaning, (by_meaning) => void set({ by_meaning })}
    />
    <Switch
      label="Ask by itself after an encounter"
      hint="When something is over that came some time, the Scribe reads it once and suggests what has changed for good. Each time costs one request. Switched off, you can still ask under “Events”. A small model on your own computer misses more, so it starts switched off there."
      disabled={!saved.memory.on}
      bind:checked={() => memory.asksAfter, (asks_after) => void set({ asks_after })}
    />
    {#if !nothing}{@render look()}{/if}
  </section>
  <section>
    <Row title="What it can and cannot do" icon="info">
      <div class="help">
        <p>
          A character is told only what happened while they were there. InnKeeper compares what the
          AI writes with the messages and holds back what gives away something that not everybody
          heard.
        </p>
        <p>
          This is not a promise. A secret can slip through when the AI tells it in quite other
          words, or in a single word, or when it can be guessed from other things that happened at
          the same time. Look at a character’s page if something must stay secret.
        </p>
        <p>
          A memory you delete can come up again while its message is in the story. Hide the message
          too, and it does not come back from there. Something of it can still stand in another
          message or another memory, so search for it if it matters. What you pinned, locked, changed
          or wrote yourself stays until you delete it.
        </p>
        <p>
          When you take somebody off a memory, they are not told it again. If its messages are read
          again, this holds for the new memory with the same title, or for those from the same
          messages. What they heard themselves can still come up from the messages, unless you hide
          those.
        </p>
      </div>
    </Row>
  </section>
</div>

{#snippet look()}
  {#if skipped.length}
    <p class="said">
      Not remembered yet: {skipped.length > 3 ? `${skipped.length} parts of the story` : skipped.map((one) => page.where(one)).join("; ")}.
      The {SCRIBE} tries again by itself, or pick another AI for it.
    </p>
  {/if}
  {#if isInDoubt}
    <p class="said">Parts that may be out of date are read anew. What you deleted there can come back.</p>
  {/if}
  <Button busy={memory.reading} onclick={read}>Have the {SCRIBE} look it over</Button>
  {#if costs >= A_LOT}
    <p class="said">What it goes over once more takes about {costs.toLocaleString()} tokens.</p>
  {/if}
{/snippet}

{#snippet group(title: string, lines: Shown[])}
  {#if lines.length}
    <section>
      <h3>{title}</h3>
      {#each lines as line (line.id)}
        <Remembered memory={line} {people} faceless={!!who} onchange={(what) => change(line, what)} />
      {/each}
    </section>
  {/if}
{/snippet}

<WriteMemory bind:open={writing} {people} onkeep={keep} />

<Dialog bind:open={dropping} title="Delete what cannot be read?">
  <p>
    {memory.unreadable.damaged === 1
      ? "One record of this story's memory is damaged and goes"
      : `${memory.unreadable.damaged} records of this story's memory are damaged and go`} for good. Your
    messages stay.
  </p>
  <p class="gap">
    If you had taken somebody off one of those memories, that can be lost with it, and they may be
    told it again. After that, everything is remembered as before.
  </p>
  {#snippet actions()}
    <Button onclick={() => (dropping = false)}>Cancel</Button>
    <Button look="danger" onclick={drop}>Delete for good</Button>
  {/snippet}
</Dialog>

<style>
  .page {
    max-width: 820px;
  }
  .doors {
    margin: 18px 0 8px;
  }
  .lead {
    max-width: 60ch;
    margin: 10px 0 16px;
    color: var(--mut);
  }
  .search {
    max-width: 420px;
  }
  section {
    padding-top: 32px;
  }
  h3 {
    margin-bottom: 6px;
  }
  .gap {
    margin-top: 18px;
  }
  .do {
    display: block;
    margin-top: 8px;
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    margin-top: 8px;
    overflow-wrap: anywhere;
  }
  .who {
    display: grid;
    justify-items: start;
    gap: 16px;
  }
  .help {
    display: grid;
    gap: 12px;
    max-width: 60ch;
  }
  .said {
    margin: 0;
    color: var(--mut);
  }
  .none {
    padding: 40px 0;
    color: var(--mut);
  }
</style>
