<script lang="ts">
  import Button from "../../src/ui/Button.svelte";
  import Dialog from "../../src/ui/Dialog.svelte";
  import Frame from "../../src/ui/Frame.svelte";
  import Icon from "../../src/ui/Icon.svelte";
  import IconButton from "../../src/ui/IconButton.svelte";
  import { type IconName, icons } from "../../src/ui/icons";
  import type { NavItem } from "../../src/ui/nav";
  import Notice from "../../src/ui/Notice.svelte";
  import Banner from "../../src/ui/Banner.svelte";
  import Empty from "../../src/ui/Empty.svelte";
  import LinkTicket from "../../src/ui/LinkTicket.svelte";
  import Panel from "../../src/ui/Panel.svelte";
  import Parcel from "../../src/ui/Parcel.svelte";
  import { art } from "./faces";
  import SearchField from "../../src/ui/SearchField.svelte";
  import Segments from "../../src/ui/Segments.svelte";
  import Select from "../../src/ui/Select.svelte";
  import Slider from "../../src/ui/Slider.svelte";
  import Strip from "../../src/ui/Strip.svelte";
  import Switch from "../../src/ui/Switch.svelte";
  import TextArea from "../../src/ui/TextArea.svelte";
  import TextField from "../../src/ui/TextField.svelte";
  import { accentNames, accents, lines, type Lines, lookNames, looks, type Look, showLook, showTheme, type Theme, voiceClass } from "../../src/ui/theme";
  import Helper from "../../src/ui/Helper.svelte";
  import Toasts from "../../src/ui/Toasts.svelte";
  import { toast } from "../../src/ui/toasts.svelte.ts";
  import TopFrame from "../../src/ui/TopFrame.svelte";
  import Everyone from "./Everyone.svelte";
  import Personas from "./Personas.svelte";
  import Pieces from "./Pieces.svelte";
  import inn from "./art/inn.webp";
  import Door from "./Door.svelte";
  import Home from "./Home.svelte";
  import Play from "./Play.svelte";
  import Whole from "./Whole.svelte";

  const nav: NavItem[] = [
    { id: "stories", label: "Home", icon: "stories", href: "#stories" },
    { id: "browse", label: "Find", icon: "browse", href: "#browse" },
    { id: "library", label: "Yours", icon: "library", href: "#library" },
    { id: "home", label: "Settings", icon: "settings", href: "#home" },
  ];
  const tools: NavItem[] = [
    { id: "people", label: "People", icon: "people", href: "#tools" },
    { id: "services", label: "AI services", icon: "key", href: "#tools" },
    { id: "back", label: "Back to parts", icon: "back", href: "#home" },
  ];
  const guests = [
    { name: "Ottoline", src: art.ottoline, accent: "purple" },
    { name: "Tam", src: art.tam, accent: "green" },
    { name: "Wren", accent: "orange" },
  ] as const;
  const along = [
    { text: "3 characters", on: true },
    { text: "The lorebook House rules", on: true },
    { text: "12 messages so far", on: false },
    { text: "Your notes to the AI", on: false },
    { text: "Wren becomes the reader's name", on: true },
  ];
  const themes = [
    { value: "system", label: "Device" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
  ] as const;
  const lineChoices = lines.map((value) => ({ value, label: `${value[0]!.toUpperCase()}${value.slice(1)}` }));
  const lookChoices = looks.map((value) => ({ value, label: lookNames[value].label }));

  let page = $state(location.hash.slice(1) || "home");
  const playing = $derived(page.startsWith("play"));
  let theme = $state<Theme>("system");
  let look = $state<Look>("velvet");
  let set = $state<Lines>("text");
  let slim = $state(false);

  let name = $state("Wren Aldous");
  let password = $state("");
  let greeting = $state("“You’re late,” Wren says, and turns the sign to Closed.");
  let model = $state("lantern");
  let temperature = $state(0.8);
  let context = $state(16000);
  let notify = $state(true);
  let agreed = $state(false);
  let query = $state("");
  let pinned = $state(false);
  let saving = $state(false);
  let presses = $state(0);

  let renaming = $state(false);
  let reading = $state(false);
  let choosing = $state(false);
  let whose = $state<"guests" | "staff">("guests");
  let answering = $state(false);
  let helping = $state(false);
  let question = $state("");
</script>

<svelte:window onhashchange={() => (page = location.hash.slice(1) || "home")} />

{#if page === "door"}
  <Door />
{:else if page === "tools"}
  <TopFrame note="Admin" items={tools} current="people">
    <h1>People</h1>
    <p>The frame for /admin: a bar along the top and a page that scrolls.</p>
  </TopFrame>
{:else}
  <Frame items={nav} current={playing ? "stories" : page} slim={slim || playing || page === "stories"} bare={playing || page === "stories"} alone={playing}>
    {#snippet strip()}
      {#if page === "home"}<Strip title="The Last Room at the Lantern" line="Played today" src={inn} href="#play" />{/if}
    {/snippet}
    {#snippet helper()}
      <Helper title="Keeper" unseen={playing} bind:open={helping}>
        <p>Ask me to find someone, or to draft something for you to keep or leave.</p>
        {#snippet foot()}<TextField label="Ask" bind:value={question} />{/snippet}
      </Helper>
    {/snippet}

    {#if playing}<Play long={page === "play-long"} size={Number(page.split("-")[1]) || 4} onhelper={() => (helping = true)} />
    {:else if page === "stories"}<Whole />
    {:else if page === "front"}<Home />
    {:else if page === "library"}<Pieces />
    {:else if page === "browse"}<Everyone />
    {:else if page === "personas"}<Personas />
    {:else}
    <div class="page">
      <header>
        <h1>Parts</h1>
        <p class="mut">Everything the screens are built from.</p>
        <p class="row"><Button small href="#tools">The admin frame</Button><Button small href="#door">The way in</Button><Button small href="#front">Home</Button></p>
      </header>

      <section class="row">
        <Segments label="Theme" options={themes} bind:value={theme} onchange={showTheme} />
        <Segments label="Look" options={lookChoices} bind:value={look} onchange={(to) => showLook(to, set)} />
        <Segments label="Lines of a story" options={lineChoices} bind:value={set} onchange={(to) => showLook(look, to)} />
      </section>
      <Switch label="Slim navigation" bind:checked={slim} />

      <section>
        <h2>Buttons</h2>
        <div class="row">
          <Button look="main" icon="stories" onclick={() => presses++}>Start a story</Button>
          <Button icon="edit" onclick={() => (renaming = true)}>Rename</Button>
          <Button look="danger" onclick={() => (answering = true)}>Delete</Button>
          <Button disabled>Not yet</Button>
          <Button look="main" busy={saving} onclick={() => ((saving = true), presses++)}>Save</Button>
        </div>
        <div class="row">
          <Button small icon="add" onclick={() => toast("Added Wren Aldous", () => presses--)}>Add</Button>
          <Button small look="main">Follow</Button>
          <Button small href="#library">Open library</Button>
          <Button small onclick={() => (reading = true)}>House rules</Button>
          <Button small onclick={() => (choosing = true)}>Rules by group</Button>
          <IconButton icon="pin" label="Pin" pressed={pinned} onclick={() => (pinned = !pinned)} />
          <IconButton icon="more" label="More" />
          <IconButton icon="retry" label="Try again" disabled />
        </div>
        <p class="mut">Pressed {presses} times</p>
      </section>

      <section class="form">
        <h2>Fields</h2>
        <SearchField label="Search characters" bind:value={query} />
        <TextField label="Name" hint="Shown above everything they say." bind:value={name} />
        <TextField
          label="Password"
          type="password"
          autocomplete="new-password"
          error={password && password.length < 12 ? "Use 12 characters or more." : undefined}
          bind:value={password}
        />
        <TextField label="Address" type="url" value="https://ai.example/v1" readonly />
        <TextField label="Key" type="key" value="sk-otter-1" />
        <TextArea label="Greeting" bind:value={greeting} />
        <Select
          label="Model"
          bind:value={model}
          options={[
            { value: "lantern", label: "Lantern 12B, on this computer" },
            { value: "harbour", label: "Harbour Large, offered by the server" },
          ]}
        />
        <Slider
          label="Temperature"
          min={0}
          max={2}
          step={0.05}
          format={(value) => value.toFixed(2)}
          hint="Higher is more surprising."
          bind:value={temperature}
        />
        <Slider
          label="Context"
          min={2000}
          max={64000}
          step={1000}
          format={(value) => `${value.toLocaleString("en")} tokens`}
          bind:value={context}
        />
        <Slider label="Top K" min={0} max={100} value={40} disabled hint="Not used by this model." />
        <Switch label="Tell me when a story moves on" hint="Only on this device." bind:checked={notify} />
        <Switch look="box" label="I have saved my recovery code" bind:checked={agreed} />
      </section>

      <section class="form">
        <h2>Notices</h2>
        <Notice>Saved so only you can open it.</Notice>
        <Notice look="warning" title="A new AI service will read this story">
          Harbour Large is run by someone else.
        </Notice>
        <Notice look="problem" title="Could not sign in">Check the password and try again.</Notice>
      </section>

      <section class="form">
        <h2>Things that belong together</h2>
        <Panel title="What goes along" icon="box" line="Only what you switch on leaves this device.">
          <Switch label="The messages so far" hint="12 messages." bind:checked={notify} />
        </Panel>
        <Empty icon="people" title="No characters yet." line="Make one, or bring in cards from another program.">
          <Button look="main" icon="add">New character</Button>
          <Button icon="share">Bring in cards</Button>
        </Empty>
      </section>

      <section>
        <h2>Where a picture will be</h2>
        <div class="wide">
          <Banner level="h3" kind="A story to try" title="The Last Room at the Lantern" line="A crooked inn, a storm, one room left." src={inn}>
            <Button look="main" icon="play">Begin the story</Button>
          </Banner>
          <Banner level="h3" kind="A story of yours" title="Slack Tide" line="No picture yet: a dark room with one lamp lit." />
        </div>
        <div class="row tickets">
          <Parcel kind="A story" title="The Last Room at the Lantern" src={inn} cast={guests} lines={along} facts={["Opens once", "Ends after 7 days"]} />
          <Parcel kind="A character" title="Wren Aldous" cast={guests.slice(2)} lines={along.slice(1, 3)} />
          <Parcel kind="A story" title="Waiting to be opened" lines={[]} facts={["Opens once"]} sealed />
        </div>
        <LinkTicket title="Slack Tide" cast={guests} link="inn.example/#share=q7Vt…9fKe" ends="Ends on 29 December">
          <Button look="main" icon="copy">Copy link</Button>
        </LinkTicket>
      </section>

      <section>
        <h2>Character colours</h2>
        <ul class="row">
          {#each accents as accent (accent)}
            <li class={["voice", voiceClass(accent)]}>{accentNames[accent]}</li>
          {/each}
        </ul>
      </section>

      <section>
        <h2>Icons</h2>
        <ul class="icons">
          {#each Object.keys(icons) as icon (icon)}
            <li><Icon name={icon as IconName} size={24} />{icon}</li>
          {/each}
        </ul>
      </section>
    </div>
    {/if}
  </Frame>
{/if}

<Toasts />

<Dialog title="Rename character" bind:open={renaming}>
  <TextField label="New name" bind:value={name} />
  {#snippet actions()}
    <Button onclick={() => (renaming = false)}>Cancel</Button>
    <Button look="main" onclick={() => (renaming = false)}>Rename</Button>
  {/snippet}
</Dialog>

<Dialog title="House rules" wide bind:open={reading}>
  {#each { length: 24 }, index}
    <p>Rule {index + 1}. Whoever finishes the tea puts the kettle back on, whatever the hour.</p>
  {/each}
</Dialog>

<Dialog title="Rules by group" bind:open={choosing}>
  <Segments label="Whose rules" options={[{ value: "guests", label: "Guests" }, { value: "staff", label: "Staff" }]} bind:value={whose} />
  {#each { length: 24 }, index}
    <p>Rule {index + 1} for {whose}. Whoever finishes the tea puts the kettle back on.</p>
  {/each}
</Dialog>

<Dialog title="Delete Wren Aldous?" dismissable={false} bind:open={answering}>
  <p>This cannot be undone.</p>
  {#snippet actions()}
    <Button onclick={() => (answering = false)}>Keep</Button>
    <Button look="danger" onclick={() => (answering = false)}>Delete</Button>
  {/snippet}
</Dialog>

<style>
  .page {
    display: grid;
    gap: 34px;
    max-width: 900px;
  }
  section {
    display: grid;
    gap: 14px;
    min-width: 0;
  }
  .wide {
    display: grid;
    gap: 14px;
    margin-bottom: 16px;
  }
  .tickets {
    align-items: start;
    margin-bottom: 16px;
  }
  .tickets > :global(*) {
    width: min(100%, 300px);
  }
  .form {
    gap: 20px;
    max-width: 520px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
  }
  .mut {
    color: var(--mut);
  }
  .voice {
    color: var(--voice);
    font-weight: 700;
  }
  .icons {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
    gap: 16px 8px;
    font-size: 14px;
  }
  .icons li {
    display: grid;
    justify-items: center;
    gap: 4px;
  }
</style>
