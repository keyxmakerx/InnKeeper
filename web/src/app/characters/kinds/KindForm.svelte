<script lang="ts">
  import { tick } from "svelte";
  import { checkKind, EngineError } from "../../../engine";
  import type { Kind } from "../../../protocol/Kind";
  import type { SectionStart } from "../../../protocol/SectionStart";
  import Button from "../../../ui/Button.svelte";
  import Choice from "../../../ui/Choice.svelte";
  import "../../../ui/control.css";
  import Dialog from "../../../ui/Dialog.svelte";
  import Icon from "../../../ui/Icon.svelte";
  import IconButton from "../../../ui/IconButton.svelte";
  import { kindIcons } from "../../../ui/icons";
  import ImportancePicker from "../../../ui/ImportancePicker.svelte";
  import KindBadge from "../../../ui/KindBadge.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import OptionCards from "../../../ui/OptionCards.svelte";
  import { type Reader, readerNames, readers } from "../../../ui/readers";
  import Switch from "../../../ui/Switch.svelte";
  import TextField from "../../../ui/TextField.svelte";
  import { accentNames, accents, voiceClass } from "../../../ui/theme";
  import { whyNot } from "../story/words";
  import type { Kinds } from "./kinds.svelte";
  import { blankKind, type Sort, sortOf, withSort } from "./values";

  type Props = {
    kinds: Kinds;
    /** Left out for a new one. */
    before?: Kind;
    /** How many of the user's pieces are of this kind. Offers to delete it. */
    uses?: number;
    onclose: () => void;
    /** A new one was saved. */
    onmade?: (kind: Kind) => void;
  };

  let { kinds, before, uses, onclose, onmade }: Props = $props();

  // A form begins with the kind as it was when it opened.
  // svelte-ignore state_referenced_locally
  let kind = $state.raw<Kind>(before ?? blankKind());
  // svelte-ignore state_referenced_locally
  /** There is no safe guess, so a new kind has to say it. */
  let people = $state<"yes" | "no" | "">(before ? (before.people ? "yes" : "no") : "");
  let open = $state(true);
  let busy = $state(false);
  let deleting = $state(false);
  let problem = $state("");
  let missing = $state<"name" | "people">();
  let list = $state<HTMLElement>();
  let form = $state<HTMLElement>();
  const id = $props.id();

  const start = $derived(kind.starts_with);
  const sort = $derived(sortOf(start));
  const offered = $derived<readonly Reader[]>(sort === "speaks" ? readers : readers.filter((one) => one !== "character"));
  const optionsFor = (reader: Reader) =>
    (offered.includes(reader) ? offered : [...offered, reader]).map((value) => ({
      value,
      label: readerNames[value],
    }));

  const change = (part: Partial<Kind>) => (kind = { ...kind, ...part });
  const begin = (part: Partial<Kind["starts_with"]>) =>
    change({ starts_with: { ...kind.starts_with, ...part } });
  const setSection = (at: number, part: Partial<SectionStart>) =>
    begin({ sections: start.sections.map((one, n) => (n === at ? { ...one, ...part } : one)) });

  async function addSection() {
    begin({ sections: [...start.sections, { title: "", reader: "everyone" }] });
    await tick();
    list?.querySelector<HTMLElement>("li:last-child input")?.focus();
  }

  async function removeSection(at: number) {
    begin({ sections: start.sections.filter((_, n) => n !== at) });
    await tick();
    const next = list?.querySelectorAll<HTMLElement>("li input")[Math.max(0, at - 1)];
    (next ?? form?.querySelector<HTMLElement>("[data-add]"))?.focus();
  }

  const close = () => (open = false);
  let made: Kind | undefined;
  /** What was made is used after that, because closing moves the focus. */
  function closed() {
    onclose();
    if (made) onmade?.(made);
  }

  async function save() {
    problem = "";
    const now = { ...kind, name: kind.name.trim(), people: people === "yes" };
    missing = !now.name ? "name" : people ? undefined : "people";
    if (missing) {
      await tick();
      form?.querySelector<HTMLElement>(missing === "name" ? "input" : "[data-people] input")?.focus();
      return;
    }
    busy = true;
    try {
      checkKind(now);
      await kinds.save(now, before);
      if (!before) made = now;
      close();
    } catch (error) {
      problem =
        error instanceof EngineError
          ? whyNot(error.message)
          : "Your browser did not let InnKeeper keep it. Try again.";
    } finally {
      busy = false;
    }
  }

  async function remove() {
    busy = true;
    problem = "";
    try {
      await kinds.remove(kind.id);
      close();
    } catch {
      problem = "It could not be deleted. Try again.";
    } finally {
      busy = false;
    }
  }
</script>

<Dialog
  bind:open
  wide
  title={deleting ? `Delete “${before?.name}”?` : before ? "Change your own kind" : "Your own kind"}
  onclose={closed}
>
  {#if deleting}
    <p>
      {#if uses}
        {uses === 1 ? "One thing is" : `${uses} things are`} of this kind. {uses === 1
          ? "It stays"
          : "They stay"} as {uses === 1 ? "it is" : "they are"}, with all the text, and
        {uses === 1 ? "shows" : "show"} as “Other” from then on.
      {:else}
        Nothing of yours is of this kind.
      {/if}
      This cannot be undone.
    </p>
  {:else}
    <form
      bind:this={form}
      id="{id}-form"
      class="form"
      onsubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <TextField
        label="What you call one of them"
        hint="Such as Spell, Ship, Family or Recipe."
        maxlength={200}
        autofocus={!before}
        error={missing === "name" && !kind.name.trim() ? "It needs a name." : undefined}
        bind:value={() => kind.name, (name) => change({ name })}
      />

      <div class="looks">
        <fieldset>
          <legend>Icon</legend>
          <div class="grid">
            {#each kindIcons as icon (icon)}
              <label class="icon">
                <input
                  type="radio"
                  name="{id}-icon"
                  value={icon}
                  aria-label={icon}
                  checked={kind.icon === icon}
                  onchange={() => change({ icon })}
                />
                <Icon name={icon} />
              </label>
            {/each}
          </div>
        </fieldset>
        <fieldset>
          <legend>Colour</legend>
          <div class="grid">
            {#each accents as accent (accent)}
              <label class={["colour", voiceClass(accent)]}>
                <input
                  type="radio"
                  name="{id}-accent"
                  value={accent}
                  aria-label={accentNames[accent]}
                  checked={kind.accent === accent}
                  onchange={() => change({ accent })}
                />
              </label>
            {/each}
          </div>
        </fieldset>
        <p class="sample">
          <span class="mut">Looks like</span>
          <KindBadge label={kind.name.trim() || "Your kind"} icon={kind.icon} accent={kind.accent} />
        </p>
      </div>

      <div>
        <h3>What they do in a story</h3>
        <OptionCards
          label="What they do in a story"
          options={[
            { value: "lore", label: "They are part of the world", about: "The AI is told about them when they matter." },
            { value: "speaks", label: "They speak", about: "They join the people of a story and talk for themselves." },
            { value: "happens", label: "They happen", about: "They start and end, like an event." },
          ] satisfies { value: Sort; label: string; about: string }[]}
          bind:value={() => sort, (sort) => begin(withSort(start, sort))}
        />
      </div>

      <fieldset data-people aria-describedby="{id}-people {id}-unanswered">
        <legend>Are they people?</legend>
        <p class="mut" id="{id}-people">
          Anyone with a mind of their own counts, elves and robots too. If you publish them in
          something NSFW or Edge, InnKeeper asks for their age.
        </p>
        <div class="row">
          {#each [["yes", "Yes"], ["no", "No"]] as const as [value, label] (value)}
            <label class="answer">
              <input type="radio" name="{id}-people" {value} bind:group={people} />{label}
            </label>
          {/each}
        </div>
        <p class="error" id="{id}-unanswered" role="status">
          {missing === "people" && !people ? "Please answer this one." : ""}
        </p>
      </fieldset>

      <div>
        <h3>Sections a new one starts with</h3>
        <p class="mut">You can still add and remove sections in each one.</p>
        <ul bind:this={list}>
          {#each start.sections as section, at}
            <li>
              <input
                class="control"
                aria-label="Name of section {at + 1}"
                placeholder="Name of the section"
                maxlength="200"
                value={section.title}
                oninput={(event) => setSection(at, { title: event.currentTarget.value })}
              />
              <Choice
                aria-label="Who reads section {at + 1}"
                options={optionsFor(section.reader)}
                bind:value={
                  () => section.reader, (reader) => setSection(at, { reader: reader as Reader })
                }
              />
              <IconButton
                icon="close"
                label="Remove {section.title || `section ${at + 1}`}"
                onclick={() => removeSection(at)}
              />
            </li>
          {/each}
        </ul>
        <Button small icon="add" data-add onclick={addSection}>Add a section</Button>
      </div>

      <div class="last">
        <ImportancePicker
          bind:value={() => start.importance, (importance) => begin({ importance })}
        />
        {#if sort === "lore"}
          <Switch
            label="Always told to the AI"
            hint="Otherwise a new one comes in when its name or its words come up. Always costs more."
            bind:checked={
              () => start.usage.always, (always) => begin({ usage: { ...start.usage, always } })
            }
          />
        {/if}
      </div>
      {#if before}
        <p class="mut">
          The name, icon and colour change wherever you use this kind. The rest is for new ones only.
        </p>
      {/if}
    </form>
  {/if}
  {#if problem}<div class="problem"><Notice look="problem">{problem}</Notice></div>{/if}
  {#snippet actions()}
    {#if deleting}
      <Button onclick={() => (deleting = false)}>Keep it</Button>
      <Button look="main" {busy} onclick={remove}>Delete it</Button>
    {:else}
      {#if before && uses !== undefined}
        <Button icon="remove" onclick={() => (deleting = true)}>Delete</Button>
      {/if}
      <Button onclick={close}>Cancel</Button>
      <Button look="main" type="submit" form="{id}-form" {busy}>Save</Button>
    {/if}
  {/snippet}
</Dialog>

<style>
  .form {
    display: grid;
    gap: 24px;
  }
  .looks {
    display: grid;
    gap: 16px;
  }
  fieldset {
    min-width: 0;
  }
  legend,
  h3 {
    margin-bottom: 6px;
    font: 600 15px/1.4 var(--ui);
  }
  .grid,
  .row,
  .sample {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .sample {
    gap: 12px;
  }
  .mut {
    color: var(--mut);
    font-size: 14px;
  }
  .icon,
  .colour {
    position: relative;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r);
    cursor: pointer;
  }
  .icon:hover {
    background: var(--soft);
  }
  .colour {
    border-color: transparent;
    border-radius: 50%;
  }
  .colour::before {
    content: "";
    width: 28px;
    height: 28px;
    border-radius: 50%;
    background: var(--voice);
  }
  .grid input {
    position: absolute;
    inset: 0;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .icon:has(:checked) {
    border-color: var(--acc);
    box-shadow: inset 0 0 0 1px var(--acc);
  }
  .colour:has(:checked) {
    border: 2.5px solid var(--ink);
  }
  .grid label:has(:focus-visible) {
    outline: 2px solid var(--acc);
    outline-offset: 2px;
  }
  .row {
    gap: 18px;
  }
  .answer {
    display: inline-flex;
    align-items: center;
    gap: 9px;
    min-height: 44px;
    cursor: pointer;
  }
  .answer input {
    appearance: none;
    width: 18px;
    height: 18px;
    margin: 0;
    border: 1.5px solid var(--edge);
    border-radius: 50%;
    background: var(--field);
    cursor: pointer;
  }
  .answer input:checked {
    border: 5.5px solid var(--acc);
    background: var(--onacc);
  }
  .error {
    color: var(--bad);
    font-size: 14px;
    font-weight: 600;
  }
  ul {
    display: grid;
    gap: 8px;
    margin: 10px 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
  }
  .last {
    display: grid;
    gap: 18px;
  }
  .problem {
    margin-top: 16px;
  }
  @media (max-width: 640px) {
    li {
      grid-template-columns: minmax(0, 1fr) auto;
      padding-bottom: 8px;
      border-bottom: 1px solid var(--edge);
    }
    li > :global(.choice) {
      grid-area: 2 / 1;
    }
  }
  @media (forced-colors: active) {
    .answer input {
      appearance: auto;
    }
    .icon:has(:checked),
    .colour:has(:checked) {
      outline: 3px solid Highlight;
    }
    .colour::before {
      forced-color-adjust: none;
    }
  }
</style>
