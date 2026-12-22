<script lang="ts">
  import { SvelteSet } from "svelte/reactivity";
  import Button from "../../src/ui/Button.svelte";
  import Fold from "../../src/ui/Fold.svelte";
  import { History } from "../../src/ui/history.svelte.ts";
  import ImportancePicker from "../../src/ui/ImportancePicker.svelte";
  import LinkPicker, { type Linkable } from "../../src/ui/LinkPicker.svelte";
  import ModelPicker from "../../src/ui/ModelPicker.svelte";
  import OnePage, { type PageLink } from "../../src/ui/OnePage.svelte";
  import OpenPiece from "../../src/ui/OpenPiece.svelte";
  import OptionCards from "../../src/ui/OptionCards.svelte";
  import PagePart from "../../src/ui/PagePart.svelte";
  import PieceList from "../../src/ui/PieceList.svelte";
  import PlanEditor from "../../src/ui/PlanEditor.svelte";
  import SavedNote from "../../src/ui/SavedNote.svelte";
  import SectionEditor from "../../src/ui/SectionEditor.svelte";
  import Segments from "../../src/ui/Segments.svelte";
  import SettingsForm from "../../src/ui/SettingsForm.svelte";
  import SideBlock from "../../src/ui/SideBlock.svelte";
  import StoryFront from "../../src/ui/StoryFront.svelte";
  import TextArea from "../../src/ui/TextArea.svelte";
  import TextField from "../../src/ui/TextField.svelte";
  import { toast } from "../../src/ui/toasts.svelte.ts";
  import UndoButton from "../../src/ui/UndoButton.svelte";
  import UsageField from "../../src/ui/UsageField.svelte";
  import WaysIn from "../../src/ui/WaysIn.svelte";
  import inn from "./art/inn.webp";
  import { inherited, rows } from "./settings";
  import { kinds, models, start, type Story, type Thing } from "./story";

  let story = $state.raw<Story>(start);
  let query = $state("");
  let open = $state<string>();
  let way = $state<string>();
  let waiting = $state(false);
  let unfolded = $state<Record<string, boolean>>({});
  // One history for the whole page, so that Undo is always the last change.
  const history = new History<Story>();

  function change(at: string, part: Partial<Story>, typing = false) {
    history.add(at, story, typing);
    story = { ...story, ...part };
  }
  function edit(id: string, where: string, part: Partial<Thing>, typing = false) {
    const things = story.things.map((one) => (one.id === id ? { ...one, ...part } : one));
    change(`${id}/${where}`, { things }, typing);
  }
  function undo() {
    story = history.undo() ?? story;
  }

  function editWay(id: string, part: object) {
    const ways = story.ways.map((one) => (one.id === id ? { ...one, ...part } : one));
    change("ways", { ways }, true);
  }

  const inPart = (part: Thing["part"]) => story.things.filter((one) => one.part === part);
  const people = $derived(inPart("people"));
  const world = $derived(inPart("world"));
  const events = $derived(inPart("events"));
  const rules = $derived(inPart("rules"));
  const parts = $derived<PageLink[]>([
    { id: "front", label: "Front page", icon: "door" },
    { id: "people", label: "People", icon: "people", count: people.length },
    { id: "world", label: "World", icon: "browse", count: world.length },
    { id: "events", label: "Events", icon: "bell", count: events.length },
    { id: "rules", label: "Rules", icon: "rule", count: rules.length },
    { id: "narrator", label: "Narrator", icon: "quill" },
    { id: "writes", label: "How it writes", icon: "settings" },
  ]);

  const MOST = 60;
  const results = $derived.by(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return story.things.filter((one) => {
      const text = `${one.name} ${one.line} ${one.kind?.label ?? ""}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  });

  // Pictures arrive as rows come near, as the app's do once it has decrypted them.
  const near = new SvelteSet<string>();
  function onnear(id: string) {
    near.add(id);
    dispatchEvent(new CustomEvent("near", { detail: id }));
  }

  const named = (things: readonly Thing[]) =>
    things.map((one) => ({
      ...one,
      src: near.has(one.id) ? one.src : undefined,
      model: models.find((model) => model.id === one.model)?.name,
    }));
  const grouped = (things: readonly Thing[]) =>
    [...new Set(things.flatMap((one) => one.group ?? []))].map(
      (group) => [group, things.filter((one) => one.group === group)] as const,
    );
  const linkable = $derived<Linkable[]>(
    story.things.map((one) => ({
      id: one.id,
      name: one.name,
      kind: { ...(one.kind ?? { label: "Person", icon: "person" }), accent: one.accent },
    })),
  );

  function visit(id: string) {
    const thing = story.things.find((one) => one.id === id);
    if (thing?.group) unfolded[thing.group] = true;
    open = id;
  }

  function add(part: Thing["part"], kind?: Thing["kind"]) {
    const thing: Thing = {
      id: crypto.randomUUID(),
      part,
      name: "",
      accent: "gray",
      importance: "standard",
      person: part === "people",
      kind,
      model: part === "people" ? models[0]!.id : undefined,
      on: part === "people" ? undefined : true,
      stories: 1,
      sections: [],
      usage: { always: false, fits: false, linked: false, words: [] },
      links: [],
      plan: part === "events" ? { starts: [], outcomes: [] } : undefined,
    };
    change(part, { things: [thing, ...story.things] });
    open = thing.id;
  }
</script>

{#snippet back(at: string, what: string)}
  <UndoButton {at} last={history.at} {what} onclick={undo} />
{/snippet}

{#snippet unfold(line: { id: string })}
  {const thing = $derived(story.things.find((one) => one.id === line.id)!)}
  <OpenPiece
    item={thing}
    {waiting}
    stories={thing.stories}
    onown={() => edit(thing.id, "name", { stories: 1 })}
    onname={(name) => edit(thing.id, "name", { name }, true)}
    online={(line) => edit(thing.id, "name", { line }, true)}
    ondone={() => (open = undefined)}
  >
    {#snippet undo()}{@render back(`${thing.id}/name`, thing.name)}{/snippet}
    {#if thing.plan}
      <div class="plan">
        <PlanEditor
          value={thing.plan}
          events={events.filter((one) => one.id !== thing.id)}
          onchange={(plan, at, typing) => edit(thing.id, at, { plan }, typing)}
        >
          {#snippet undo(at, name)}{@render back(`${thing.id}/${at}`, name)}{/snippet}
        </PlanEditor>
      </div>
    {/if}
    <SectionEditor
      sections={thing.sections}
      adjust={async (section, wish) => `${section.text} (${wish.toLowerCase()})`}
      readers={thing.person ? undefined : ["everyone", "narrator", "nobody"]}
      start={thing.person ? "character" : "everyone"}
      onchange={(sections, at, typing) => edit(thing.id, at, { sections }, typing)}
    >
      {#snippet undo(at, name)}{@render back(`${thing.id}/${at}`, name)}{/snippet}
    </SectionEditor>
    {#snippet side()}
      {#if thing.person}
        <SideBlock title="Speaks through">
          {#snippet undo()}{@render back(`${thing.id}/model`, "the model")}{/snippet}
          <ModelPicker
            {models}
            bind:value={() => thing.model, (model) => edit(thing.id, "model", { model })}
          />
        </SideBlock>
      {/if}
      <SideBlock title="How important">
        {#snippet undo()}{@render back(`${thing.id}/importance`, "how important it is")}{/snippet}
        <ImportancePicker
          unseen
          bind:value={
            () => thing.importance, (importance) => edit(thing.id, "importance", { importance })
          }
        />
      </SideBlock>
      {#if !thing.plan}
        <SideBlock title="Comes in">
          {#snippet undo()}{@render back(`${thing.id}/usage`, "when it comes in")}{/snippet}
          <UsageField value={thing.usage} onchange={(usage) => edit(thing.id, "usage", { usage })} />
        </SideBlock>
      {/if}
      <SideBlock title="Goes with">
        {#snippet undo()}{@render back(`${thing.id}/links`, "what it goes with")}{/snippet}
        <LinkPicker
          label="Goes with"
          unseen
          options={linkable.filter((one) => one.id !== thing.id)}
          onopen={visit}
          bind:chosen={() => thing.links, (links) => edit(thing.id, "links", { links })}
        />
      </SideBlock>
    {/snippet}
  </OpenPiece>
{/snippet}

{#snippet list(label: string, things: readonly Thing[])}
  <PieceList
    {label}
    items={named(things)}
    bind:open
    {onnear}
    onswitch={(id, on) => edit(id, "on", { on })}
    opened={unfold}
  />
{/snippet}

{#snippet folds(things: readonly Thing[])}
  {#each grouped(things) as [group, inside] (group)}
    <Fold
      title={group}
      count={inside.length}
      faces={inside[0]?.person ? inside : []}
      bind:open={() => unfolded[group] ?? false, (on) => (unfolded[group] = on)}
    >
      {@render list(group, inside)}
    </Fold>
  {/each}
{/snippet}

<OnePage
  title={story.title || "A story with no name"}
  {parts}
  bind:query
  back={{ label: "Your stories", href: "#library" }}
>
  {#snippet action()}<Button look="main" href="#play">Play</Button>{/snippet}
  {#snippet note()}<SavedNote {waiting} />{/snippet}
  {#snippet found()}
    <h2 class="results" role="status">{results.length.toLocaleString()} found on this page</h2>
    {@render list("Found", results.slice(0, MOST))}
    {#if results.length > MOST}<p class="mut">Showing the first {MOST}. Type more to narrow it.</p>{/if}
  {/snippet}

  <StoryFront
    title={story.title}
    line={story.line}
    src={inn}
    ontitle={(title) => change("front", { title }, true)}
    online={(line) => change("front", { line }, true)}
    onpicture={() => toast("The picture picker opens here")}
  >
    {#snippet undo()}{@render back("front", "the front page")}{/snippet}
    <Button look="main" href="#play">Continue the story</Button>
    <Button onclick={() => (waiting = !waiting)}>Start fresh</Button>
  </StoryFront>
  <WaysIn ways={story.ways} bind:open={way} onadd={() => toast("A new way in opens here")}>
    {#snippet opened(one)}
      <div class="way">
        <TextField label="Name" bind:value={() => one.name, (name) => editWay(one.id, { name })} />
        <TextField label="In one line" bind:value={() => one.line ?? "", (line) => editWay(one.id, { line })} />
        <TextArea
          label="How it begins"
          bind:value={
            () => story.ways.find((other) => other.id === one.id)?.text ?? "", (text) => editWay(one.id, { text })
          }
        />
        <div class="row">
          <Button look="main" onclick={() => (way = undefined)}>Done</Button>
          {@render back("ways", "this way in")}
        </div>
      </div>
    {/snippet}
  </WaysIn>

  <PagePart id="people" title="People" count={people.length}>
    {#snippet action()}
      {@render back("people", "the people")}
      <Button small icon="add" onclick={() => add("people")}>New person</Button>
    {/snippet}
    <h3 class="now">In the scene now</h3>
    {@render list("In the scene now", people.filter((one) => !one.group))}
    {@render folds(people)}
  </PagePart>
  <PagePart id="world" title="World" count={world.length}>
    {#snippet action()}
      {@render back("world", "the world")}
      <Button small icon="add" onclick={() => add("world", kinds.place)}>New</Button>
    {/snippet}
    {@render list("World", world.filter((one) => !one.group))}
    {@render folds(world)}
  </PagePart>
  <PagePart id="events" title="Events" count={events.length}>
    {#snippet action()}
      {@render back("events", "the events")}
      <Button small icon="add" onclick={() => add("events", kinds.event)}>New event</Button>
    {/snippet}
    {@render list("Events", events)}
  </PagePart>
  <PagePart id="rules" title="Rules" count={rules.length}>
    {#snippet action()}
      {@render back("rules", "the rules")}
      <Button small icon="add" onclick={() => add("rules", kinds.rule)}>New rule</Button>
    {/snippet}
    {@render list("Rules", rules)}
  </PagePart>
  <PagePart id="narrator" title="Narrator">
    {#snippet action()}{@render back("narrator", "the narrator")}{/snippet}
    <OptionCards
      label="Who tells the story"
      options={[
        { value: "beside", label: "A narrator beside the cast", about: "Describes the world. Each character speaks for themselves." },
        { value: "all", label: "The narrator plays everyone", about: "One model writes the whole scene. Cheaper with a large cast." },
        { value: "none", label: "No narrator", about: "Only the characters speak." },
      ]}
      bind:value={() => story.narrator, (narrator) => change("narrator", { narrator })}
    />
    {#if story.narrator === "beside"}
      <div class="steps">
        <h3>Speaks</h3>
        <Segments
          label="When the narrator speaks"
          options={[
            { value: "needed", label: "When needed" },
            { value: "first", label: "First" },
            { value: "last", label: "Last" },
            { value: "asked", label: "When asked" },
          ]}
          bind:value={() => story.steps, (steps) => change("narrator", { steps })}
        />
      </div>
    {/if}
  </PagePart>
  <PagePart id="writes" title="How it writes">
    {#snippet action()}{@render back("writes", "how it writes")}{/snippet}
    <div class="writes">
      <SettingsForm
        {rows}
        {inherited}
        bind:values={() => story.settings, (settings) => change("writes", { settings })}
      />
    </div>
  </PagePart>
</OnePage>

<style>
  .now {
    margin-bottom: 2px;
    color: var(--mut);
    font-size: 14px;
    font-weight: 600;
  }
  .results {
    padding: 26px 0 10px;
  }
  .mut {
    margin-top: 14px;
    color: var(--mut);
  }
  .way {
    display: grid;
    gap: 16px;
    max-width: 620px;
  }
  .row,
  .steps {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
  }
  .steps {
    margin-top: 18px;
  }
  .plan {
    margin-bottom: 22px;
  }
  .writes {
    max-width: 560px;
  }
</style>
