<script lang="ts">
  import Button from "../../../src/ui/Button.svelte";
  import CharacterCard from "../../../src/ui/CharacterCard.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import Notice from "../../../src/ui/Notice.svelte";
  import OptionCards from "../../../src/ui/OptionCards.svelte";
  import Portrait from "../../../src/ui/Portrait.svelte";
  import Row from "../../../src/ui/Row.svelte";
  import SceneCard from "../../../src/ui/SceneCard.svelte";
  import Select from "../../../src/ui/Select.svelte";
  import Switch from "../../../src/ui/Switch.svelte";
  import TextField from "../../../src/ui/TextField.svelte";
  import WordsField from "../../../src/ui/WordsField.svelte";
  import { faces, lantern, type Level } from "./data";

  const levels = [
    { value: "sfw", label: "SFW", about: "Nothing sexual. Everyone sees it." },
    { value: "nsfw", label: "NSFW", about: "Sexual content between adults." },
    { value: "edge", label: "Edge", about: "What most NSFW readers would not want to come across." },
  ] as const;
  const cast = [faces.wren, faces.ivo, faces.ottoline, faces.tam];

  let pen = $state("Oddments");
  let line = $state(lantern.line);
  let tags = $state(["mystery", "cosy"]);
  let level = $state<Level>();
  let themes = $state<string[]>([]);
  let ages = $state([41, 34, 52, undefined as number | undefined]);
  let papers = $state(false);
  let named = $state(true);
  let adults = $state(false);
  let sure = $state(false);
  let done = $state(false);

  const mature = $derived(level === "nsfw" || level === "edge");
  const young = $derived(mature && ages.some((age) => age === undefined || age < 18));
  /** What still stands in the way, in the order it is on the page. */
  const missing = $derived(
    [
      !level && "Choose a level",
      level === "edge" && !themes.length && "Name at least one theme",
      young && "Give everyone an age of 18 or over",
      mature && !young && !adults && "Confirm that everyone is an adult",
      !sure && "Say that you have looked through it",
    ].filter((one) => typeof one === "string"),
  );
</script>

<div class={["page", { done }]}>
  <a class="back" href="#library"><Icon name="back" size={18} />Library</a>
  {#if done}
    <h1>It is on the shelf</h1>
    <div class="card"><SceneCard title={lantern.title} line="by {pen}" src={lantern.src} {cast} href="#library" /></div>
    <p>Your own copy stays private, and playing it changes nothing here. When you improve it, come back and publish a new version.</p>
    <div class="row"><Button look="main" href="#library">See it in the library</Button><Button onclick={() => (done = false)}>Take it back out</Button></div>
  {:else}
    <h1>Publish a story</h1>
    <Notice title="This makes a copy that others can read">Everyone on this server can read and copy it, and so can whoever runs it. Your chats and characters you play never go along.</Notice>

    <section>
      <h2>How it will look</h2>
      <div class="look">
        <div class="card"><SceneCard title={lantern.title} line="by {pen}" src={lantern.src} {cast} /></div>
        <div class="fields">
          <Select label="Published by" bind:value={pen} options={[{ value: "Oddments", label: "Oddments" }, { value: "Saltglass", label: "Saltglass" }, { value: "new", label: "A new pen name…" }]} hint="Others see only this name. The server’s admin can see it is you." />
          <TextField label="In a few words" bind:value={line} />
          <WordsField label="Tags" bind:words={tags} placeholder="Add a tag" />
        </div>
      </div>
    </section>

    <section>
      <h2>Who should come across it?</h2>
      <OptionCards label="Level" options={levels} bind:value={level} />
      {#if mature}
        <div class="more">
          <WordsField label={level === "edge" ? "Themes, so people can steer clear" : "Themes, if it has any"} bind:words={themes} placeholder="In your own words" />
          <fieldset>
            <legend>How old is everyone?</legend>
            {#each cast as one, index (one.name)}
              <label class={{ low: ages[index] === undefined || ages[index]! < 18 }}>
                <Portrait {...one} size="small" /><span>{one.name}</span>
                <input class="control" type="number" inputmode="numeric" min="0" bind:value={ages[index]} aria-label="Age of {one.name}" />
              </label>
            {/each}
          </fieldset>
          <Switch look="box" label="Everyone in it is an adult, also people who are only mentioned" bind:checked={adults} />
        </div>
      {/if}
    </section>

    <section>
      <h2>Look at this first</h2>
      {#if named}
        <div class="found">
          <p><b>Mara, the character you play, is named</b> in Wren’s “What she hides”:</p>
          <blockquote>She was the guest the key chose, long before <mark>Mara</mark> came through the door.</blockquote>
          <div class="row"><Button small look="main" onclick={() => (named = false)}>Write “the visitor” instead</Button><Button small onclick={() => (named = false)}>Leave it</Button></div>
        </div>
      {:else}
        <p class="fine"><Icon name="done" size={18} />Nothing else of yours was found: no email, no names you play, nothing copied from your chats.</p>
      {/if}
    </section>

    <section>
      <h2>Everything that goes along</h2>
      <Row icon="people" title="4 characters" line="Wren Aldous, Ivo Marsh, Ottoline, Tam">
        <ul class="cast">{#each cast as one (one.name)}<li><CharacterCard name={one.name} line="3 sections" src={one.src} accent={one.accent} /></li>{/each}</ul>
      </Row>
      <Row icon="place" title="8 places and things" line="The Lantern Inn, The Brass Key, The Lamplighters and 5 more"><p>The Lantern Inn: Seven rooms, one stair, and a lamp that is never out.</p></Row>
      <Row icon="bell" title="2 events" line="Shown to readers as spoilers"><p>The Fourth Step Creaks: Every candle on the landing leans the same way.</p></Row>
      <div class="own">
        <Switch label="Old papers, 297 entries" hint="A lorebook of its own that this story uses. Goes along only if you say so." bind:checked={papers} />
      </div>
      <Row icon="lock" title="Stays with you" line="2 sections for no AI, your settings, and which AI each one uses"><p>Wren: “Notes to myself”. Ivo: “Ideas for later”.</p></Row>
    </section>

    <section class="end">
      <Switch look="box" label="I have looked through it" hint="You can take it out again at any time. Copies that people already made stay theirs." bind:checked={sure} />
      {#if missing.length}<p class="mut" role="status">Still to do: {missing.join(". ")}.</p>{/if}
      <div class="row"><Button look="main" disabled={missing.length > 0} onclick={() => (done = true)}>Publish</Button><Button href="#library">Not yet</Button></div>
    </section>
  {/if}
</div>

<style>
  .page {
    max-width: 800px;
  }
  .done {
    display: grid;
    justify-items: start;
    gap: 14px;
  }
  .done h1,
  .done .card {
    margin: 0;
  }
  .done .card {
    width: 100%;
  }
  .back {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    color: var(--ink);
    font-weight: 600;
    text-decoration: none;
  }
  h1 {
    margin-bottom: 16px;
  }
  section {
    padding-top: 36px;
  }
  h2 {
    margin-bottom: 12px;
  }
  .card {
    max-width: 330px;
    margin-bottom: 14px;
  }
  .look {
    display: grid;
    grid-template-columns: 300px minmax(0, 1fr);
    gap: 28px;
  }
  .fields,
  .more {
    display: grid;
    gap: 16px;
  }
  .more {
    margin-top: 18px;
  }
  legend {
    margin-bottom: 8px;
    font-weight: 600;
  }
  label {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 6px 0;
  }
  label span {
    flex: 1;
  }
  label input {
    width: 90px;
  }
  .low input {
    border-color: var(--bad);
  }
  .found {
    padding: 14px 16px;
    border-left: 4px solid var(--brass);
    background: var(--panel);
  }
  blockquote {
    margin: 8px 0 12px;
    font-style: italic;
  }
  mark {
    background: var(--mark);
    color: var(--onmark);
  }
  .fine {
    display: flex;
    gap: 9px;
    color: var(--ok);
  }
  .fine :global(svg) {
    flex: none;
    margin-top: 3px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .cast {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
    gap: 16px;
  }
  .own {
    padding: 14px 4px;
    border-bottom: 1px solid var(--line);
  }
  .end {
    display: grid;
    gap: 14px;
  }
  .mut {
    color: var(--mut);
    font-size: 15px;
  }
  @media (max-width: 640px) {
    .look {
      grid-template-columns: minmax(0, 1fr);
    }
    .cast {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
</style>
