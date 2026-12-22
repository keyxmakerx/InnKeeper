<script lang="ts">
  import Button from "../../src/ui/Button.svelte";
  import CharacterCard from "../../src/ui/CharacterCard.svelte";
  import { History } from "../../src/ui/history.svelte.ts";
  import type { Importance } from "../../src/ui/importance";
  import ImportanceMarks from "../../src/ui/ImportanceMarks.svelte";
  import ImportancePicker from "../../src/ui/ImportancePicker.svelte";
  import KindBadge from "../../src/ui/KindBadge.svelte";
  import LinkPicker, { type Linkable } from "../../src/ui/LinkPicker.svelte";
  import { NotAdjusted, type Adjust, type SectionValue } from "../../src/ui/readers";
  import SceneCard from "../../src/ui/SceneCard.svelte";
  import SectionEditor from "../../src/ui/SectionEditor.svelte";
  import type { SettingValue } from "../../src/ui/settings";
  import SettingsForm from "../../src/ui/SettingsForm.svelte";
  import { toast } from "../../src/ui/toasts.svelte.ts";
  import UndoButton from "../../src/ui/UndoButton.svelte";
  import WordsField from "../../src/ui/WordsField.svelte";
  import inn from "./art/inn.webp";
  import ivo from "./art/ivo.webp";
  import wren from "./art/wren.webp";
  import { inherited, rows } from "./settings";

  const place = { label: "Place", icon: "place", accent: "green" } as const;
  const thing = { label: "Thing", icon: "box", accent: "gold" } as const;
  const event = { label: "Event", icon: "hourglass", accent: "pink" } as const;
  const options: Linkable[] = [
    { id: "inn", name: "The Lantern Inn", kind: place },
    { id: "path", name: "The Lantern Path", kind: place },
    { id: "key", name: "The Brass Key", kind: thing },
    { id: "step", name: "The Fourth Step Creaks", kind: event },
  ];

  let importance = $state<Importance>("important");
  let words = $state(["key", "brass"]);
  let links = $state(["inn", "gone"]);
  let sections = $state<SectionValue[]>([
    {
      id: "look",
      title: "Appearance",
      text: "Copper hair that has never once stayed pinned. Rolled sleeves, leather apron.",
      reader: "everyone",
      locked: false,
    },
    {
      id: "manner",
      title: "How they talk",
      text: "Dry and gentle. Asks questions she knows the answers to.",
      reader: "character",
      locked: false,
    },
    {
      id: "secret",
      title: "What she hides",
      text: "She was the guest the key chose, forty winters ago.",
      reader: "narrator",
      locked: true,
    },
  ]);

  const adjust: Adjust = async (section, wish, signal) => {
    if (wish === "fail") throw new Error("No answer");
    if (wish === "refuse") throw new NotAdjusted("Lantern 12B declined to write this.");
    if (wish === "say no") throw new NotAdjusted("");
    // Answers only once it is stopped, as a service that ignores Stop would.
    if (wish === "late") await new Promise((done) => signal.addEventListener("abort", done));
    return `${section.text} (${wish.toLowerCase()})`;
  };

  const history = new History<SectionValue[]>();

  let values = $state<Record<string, SettingValue>>({});
</script>

<div class="page">
  <h1>Characters and lore</h1>
  <p><Button href="#stories">The page of one story</Button></p>

  <section>
    <h2>Cards</h2>
    <div class="cards">
      <CharacterCard
        name="Wren Aldous"
        line="Innkeeper and hedge witch"
        src={wren}
        accent="orange"
        model="Lantern 12B"
        onmodel={() => toast("The model picker opens here")}
        href="#library"
      />
      <CharacterCard name="Ivo Marsh" line="Guest of the upper floor" src={ivo} accent="purple" model="Quill 70B" href="#library" />
      <CharacterCard name="Ottoline Feverfew-Brackwater" line="Collects debts, and buttons, and occasionally the people who owe them" accent="teal" href="#library" />
    </div>
    <div class="scenes">
      <SceneCard
        title="The Last Room at the Lantern"
        line="Made by you"
        src={inn}
        cast={[
          { name: "Wren", src: wren, accent: "orange" },
          { name: "Ivo", src: ivo, accent: "purple" },
          { name: "Ottoline", accent: "teal" },
        ]}
        href="#stories"
      />
    </div>
    <p class="row"><KindBadge {...place} /><KindBadge {...thing} /><KindBadge {...event} /></p>
    <p class="row"><ImportanceMarks value="minor" /><ImportanceMarks value="critical" /></p>
  </section>

  <section class="form">
    <h2>When it matters</h2>
    <ImportancePicker bind:value={importance} />
    <WordsField label="Trigger words" bind:words />
    <LinkPicker {options} bind:chosen={links} />
  </section>

  <section>
    <h2>Sections</h2>
    <SectionEditor
      bind:sections
      {adjust}
      limit={5}
      onchange={(_, at, typing) => history.add(at, sections, typing)}
    >
      {#snippet asks()}
        Goes to Lantern 12B on your own computer.
        <Button small onclick={() => toast("The model picker opens here")}>Change</Button>
      {/snippet}
      {#snippet undo(at, name)}
        <UndoButton
          {at}
          last={history.at}
          what={name}
          onclick={() => (sections = history.undo() ?? sections)}
        />
      {/snippet}
    </SectionEditor>
  </section>

  <section class="form">
    <h2>Settings</h2>
    <SettingsForm {rows} {inherited} bind:values />
  </section>
</div>

<style>
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 34px;
    max-width: 780px;
  }
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
  .form {
    gap: 22px;
    max-width: 560px;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(110px, 150px));
    gap: 20px 16px;
  }
  .scenes {
    max-width: 300px;
  }
  .row {
    display: flex;
    gap: 18px;
  }
</style>
