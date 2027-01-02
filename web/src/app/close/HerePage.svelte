<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { CloseChoices } from "../../protocol/CloseChoices";
  import type { Piece } from "../../protocol/Piece";
  import type { StoryClose } from "../../protocol/StoryClose";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Panel from "../../ui/Panel.svelte";
  import { showPicture } from "../../ui/picture";
  import Portrait from "../../ui/Portrait.svelte";
  import Row from "../../ui/Row.svelte";
  import SavedNote from "../../ui/SavedNote.svelte";
  import Segments from "../../ui/Segments.svelte";
  import TextArea from "../../ui/TextArea.svelte";
  import WayBack from "../../ui/WayBack.svelte";
  import { Models } from "../ai/mine.svelte";
  import { NAME } from "../assistant/name";
  import { askKeeper } from "../assistant/opener.svelte";
  import { hasMinors, withoutAge } from "../characters/level";
  import PageNotices from "../characters/PageNotices.svelte";
  import { StoryPage } from "../characters/story/page.svelte";
  import { hadOthers } from "../chat/groups";
  import { Pictures } from "../chat/pictures.svelte";
  import { address } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import { describe } from "../together/services";
  import Ask from "./Ask.svelte";
  import { choicesAt, choicesIn, type ClosingLevel, inWords, levelName, questions, type Question } from "./choices";
  import { CLOSE_LIMITS, closeOf, closePart, NO_CHOICES, OwnClose, withAnswer, withPersonClose } from "./close.svelte";
  import DoesNotOpen from "./DoesNotOpen.svelte";

  let { data, story: id }: Inside & { story: string } = $props();

  // The shell makes a new screen for another story.
  // svelte-ignore state_referenced_locally
  const models = new Models(data);
  // svelte-ignore state_referenced_locally
  const page = new StoryPage(data, id, (service) => describe(models, service));
  // svelte-ignore state_referenced_locally
  const pictures = new Pictures(data);
  // svelte-ignore state_referenced_locally
  const own = new OwnClose(data);
  // svelte-ignore state_referenced_locally
  let problem = $state.raw(data.problem);
  onMount(() => {
    void page.open();
    return data.subscribe(() => (problem = data.problem));
  });
  onDestroy(() => {
    page.close();
    pictures.close();
    models.close();
    own.close();
    void showPicture(undefined);
  });
  // What was just typed goes into the store before the page can be closed.
  const hidden = () => document.visibilityState === "hidden" && void page.flush();
  const leaving = (event: BeforeUnloadEvent) => {
    if (!page.isAtRisk()) return;
    event.preventDefault();
    void page.flush();
  };

  const story = $derived(page.story);
  const people = $derived(page.cast.filter(({ piece }) => !page.personas.some((one) => one.id === piece.id)));
  const everybody = $derived([...people.map(({ piece }) => piece), ...page.personas]);
  /** Then there is nothing to set here, for nobody. */
  const isYoung = $derived(hasMinors(everybody));
  /** Nobody without a stated age can be set up here either. */
  const grown = $derived(isYoung ? [] : people.filter(({ piece }) => !withoutAge([piece]).length));
  $effect(() => pictures.want([story?.picture, ...people.map(({ piece }) => piece.picture)]));
  // The page belongs to the story, so it keeps the colours of its picture.
  $effect(() => void showPicture(pictures.src(story?.picture), story?.colours));

  const level = $derived<ClosingLevel>(story?.level === "edge" ? "edge" : "nsfw");
  const name = $derived(levelName[level]);
  const close = $derived(story ? closeOf(story) : undefined);
  const above = $derived(choicesAt(own.menus, level));
  const now = $derived(story ? choicesIn(own.menus, level, story) : above);

  /** Why nothing here counts at the moment. */
  const why = $derived.by(() => {
    if (!story) return undefined;
    if (page.isShared || hadOthers(story)) return "Others play in this story, or have played in it.";
    if (isYoung) return "Somebody in this story is under 18.";
    if (story.level !== "nsfw" && story.level !== "edge") return "This story is neither NSFW nor Edge. You change that under “How it is told”.";
    const [first, ...others] = withoutAge(everybody).map(nameOf);
    if (first) return `${first}${others.length ? ` and ${others.length} more have` : " has"} no stated age yet.`;
    return undefined;
  });

  const asked = $derived<readonly Question[]>([
    "first_move",
    "pace",
    "detail",
    "afterwards",
    ...(level === "edge" ? (["leads", "checks_in"] as const) : []),
  ]);
  const waiting = $derived(level === "edge" ? [...own.menus.nsfw.themes, ...own.menus.edge.themes].filter(({ how }) => how === "ask_first") : []);
  const isChanged = $derived(
    !!close && (Object.values(close.choices).some((one) => one !== null) || close.people.some((one) => one.may_begin !== null)),
  );

  const save = (at: string, next: StoryClose, typing = false) => page.edit(at, closePart(next), typing);
  const choose = (part: Partial<CloseChoices>) => save("close", { ...close!, choices: { ...close!.choices, ...part } });
  const asBefore = () =>
    save("close", { ...close!, choices: { ...NO_CHOICES }, people: close!.people.map((one) => ({ ...one, may_begin: null })) });
  const of = (piece: string) => close?.people.find((one) => one.piece === piece);
  const mayBegin = (piece: string) => of(piece)?.may_begin ?? (now.first_move !== null && now.first_move !== "only_me");
  const nameOf = (piece: Piece) => piece.name.trim() || "Somebody without a name";
  /** With more people than this, each unfolds on its own. */
  const MOST_OPEN = 5;
  const may = [
    { value: "yes", label: "May begin" },
    { value: "no", label: "Waits for me" },
  ];
  const answers = [
    { value: "ask", label: "Ask me" },
    { value: "yes", label: "Yes, here" },
    { value: "no", label: "Not here" },
  ];
  function answer(theme: string, value: string) {
    if (value !== "ask") return save("close", withAnswer(close!, own.menus, theme, value === "yes"));
    save("close", { ...close!, themes: close!.themes.filter((one) => one.id !== theme) });
  }
</script>

{#snippet person(piece: Piece)}
  <div class="what">
    <Segments
      label="{nameOf(piece)}, first move"
      options={may}
      bind:value={() => (mayBegin(piece.id) ? "yes" : "no"),
      (value) => save("close", withPersonClose(close!, piece.id, { may_begin: value === "yes" }))}
    />
    <div class="text">
      <TextArea
        label="When close"
        rows={2}
        maxlength={CLOSE_LIMITS.person}
        bind:value={() => of(piece.id)?.text ?? "", (text) => save(`close ${piece.id}`, withPersonClose(close!, piece.id, { text }), true)}
      />
    </div>
  </div>
{/snippet}

<svelte:window onbeforeunload={leaving} onpagehide={() => void page.flush()} />
<svelte:document onvisibilitychange={hidden} />

{#if page.state === "opening" || !own.ready}
  <p class="unseen" role="status">Opening the story…</p>
{:else if page.state === "open" && story && close}
  <div class="page">
    <WayBack label="Back to the story" href={address.play(id)} />
    <header>
      <h1>When it gets close</h1>
      <p class="lead">
        Only in “{story.name || "a story with no name"}”. It begins with your {name} menu, and what you change here counts only here.
      </p>
      {#if !isYoung}
        <div class="keeper">
          <Button icon="quill" onclick={() => askKeeper({ words: "In this story, when it gets close: " })}>Work on it with {NAME}</Button>
          <SavedNote waiting={page.waiting()} />
        </div>
      {/if}
    </header>
    <PageNotices {data} {page} {problem} {id} what="story" />
    {#if own.problem}<DoesNotOpen {data} problem={own.problem} />{/if}
    {#if why}<Notice title="Nothing here counts right now">{why}</Notice>{/if}

    {#if grown.length}
      <Panel title="The people">
        {#if grown.length > MOST_OPEN}
          {#each grown as { piece } (piece.id)}
            <Row
              title={nameOf(piece)}
              line={[may[mayBegin(piece.id) ? 0 : 1]!.label, of(piece.id)?.text.trim()].filter(Boolean).join(" · ")}
            >
              {@render person(piece)}
            </Row>
          {/each}
        {:else}
          <ul>
            {#each grown as { piece } (piece.id)}
              <li>
                <Portrait name={piece.name} src={pictures.src(piece.picture)} accent={piece.accent ?? undefined} />
                <div>
                  <strong>{nameOf(piece)}</strong>
                  {@render person(piece)}
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </Panel>
    {/if}

    {#if !isYoung}
      <Panel title="Changed for this story">
        <div>
          {#each asked as which (which)}
            <Row
              title={questions[which].short}
              line={close.choices[which] === null ? inWords(which, now[which]) : `${inWords(which, now[which])}, only here`}
            >
              <Ask
                {which}
                titled={false}
                value={close.choices[which]}
                above={{ name, value: above[which] }}
                onchange={choose}
              />
            </Row>
          {/each}
        </div>
        {#if isChanged}
          <div class="back"><Button icon="undo" onclick={asBefore}>All as in my {name} menu</Button></div>
        {/if}
      </Panel>

      {#if waiting.length}
        <Panel title="Themes that ask first" line="“Ask me” waits under the soft dot until it fits.">
          <ul>
            {#each waiting as theme (theme.id)}
              {const given = $derived(close.themes.find((one) => one.id === theme.id))}
              <li class="theme">
                <strong>{theme.text}</strong>
                <Segments
                  label={theme.text}
                  options={answers}
                  bind:value={() => (given ? (given.yes ? "yes" : "no") : "ask"), (value) => answer(theme.id, value)}
                />
              </li>
            {/each}
          </ul>
        </Panel>
      {/if}
    {/if}
    <p><a href={address[level]}>Your {name} menu</a></p>
  </div>
{:else if page.state !== "closed"}
  <div class="page">
    <h1>This story does not open</h1>
    <p class="lead">
      {page.state === "gone"
        ? "It was deleted, or the link is from another account."
        : page.state === "newer"
          ? "A newer InnKeeper wrote it. Load this page again to get the new version."
          : "It is not on this device yet, or it can’t be opened right now."}
    </p>
    <div><Button href={address.start}>Your stories</Button></div>
  </div>
{/if}

<style>
  .page { display: grid; grid-template-columns: minmax(0, 1fr); gap: 22px; max-width: 760px; }
  .lead { max-width: 56ch; margin-top: 6px; color: var(--mut); overflow-wrap: anywhere; }
  .keeper { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin-top: 12px; }
  ul { display: grid; gap: 22px; margin: 0; padding: 0; list-style: none; }
  li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 14px; }
  li.theme { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 16px; }
  .what { display: grid; justify-items: start; gap: 8px; min-width: 0; padding: 6px 0; }
  .text { width: 100%; }
  strong { font-weight: 600; overflow-wrap: anywhere; }
  .back { margin-top: 14px; }
</style>
