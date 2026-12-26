<script lang="ts">
  import { onDestroy, type Snippet, untrack } from "svelte";
  import type { Audience } from "../../protocol/Audience";
  import type { MessageReader } from "../../protocol/MessageReader";
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import type { Speaker } from "../../protocol/Speaker";
  import AsksYou from "../../ui/AsksYou.svelte";
  import Button from "../../ui/Button.svelte";
  import { outside, type Speaker as Shown } from "../../ui/cast";
  import Compose from "../../ui/Compose.svelte";
  import Covered from "../../ui/Covered.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import GoingTo from "../../ui/GoingTo.svelte";
  import Message from "../../ui/Message.svelte";
  import Ledger from "../../ui/Ledger.svelte";
  import LedgerNews from "../../ui/LedgerNews.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import NextUp from "../../ui/NextUp.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Rewrite from "../../ui/Rewrite.svelte";
  import ReadBack from "../../ui/ReadBack.svelte";
  import Said from "../../ui/Said.svelte";
  import Stage from "../../ui/Stage.svelte";
  import Stamp from "../../ui/Stamp.svelte";
  import StoryLog from "../../ui/StoryLog.svelte";
  import StoryNote from "../../ui/StoryNote.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import { orderNames } from "../../ui/TurnOrder.svelte";
  import WholeCast from "../../ui/WholeCast.svelte";
  import { SCRIBE } from "../ai/jobs";
  import type { MapOthers } from "../map/page.svelte";
  import { Models, sameModel } from "../ai/mine.svelte";
  import { Aloud, lineOf } from "../aloud/aloud.svelte";
  import AloudNote from "../aloud/AloudNote.svelte";
  import ReadAloud from "../aloud/ReadAloud.svelte";
  import VoicesPage from "../aloud/VoicesPage.svelte";
  import { NAME } from "../assistant/name";
  import { calledFor, whatHappened } from "./happens";
  import { opener } from "../assistant/opener.svelte";
  import type { Data } from "../data";
  import SearchStory from "../search/SearchStory.svelte";
  import type { Asks } from "../together/gate";
  import { address } from "../shell/address";
  import { screens } from "../shell/screens";
  import SyncNotice from "../shell/SyncNotice.svelte";
  import AllowReader from "./AllowReader.svelte";
  import ChooseModel from "./ChooseModel.svelte";
  import DeleteMessage from "./DeleteMessage.svelte";
  import { groupThatHeard, inSteps, isCovered } from "./groups";
  import HereSheet from "./HereSheet.svelte";
  import { journey } from "./journey.svelte";
  import LeaveBehind from "./LeaveBehind.svelte";
  import MemoryScreen from "../memory/MemoryScreen.svelte";
  import { YOU } from "./ledger.svelte";
  import { markText } from "./marks";
  import { moodSuggestions } from "./moods";
  import MessageTools from "./MessageTools.svelte";
  import { modelFor } from "./models";
  import { meanwhileOf } from "./personas";
  import PictureOfMessage from "./PictureOfMessage.svelte";
  import Personas from "./Personas.svelte";
  import { Pictures } from "./pictures.svelte";
  import { inOneLine, type Passing, placeInWords } from "./places.svelte";
  import WaysToBegin from "./WaysToBegin.svelte";
  import { Playing } from "./playing.svelte";
  import { pace } from "./reading.svelte";
  import { isDeleted, isPerson, speakerId } from "./story.svelte";
  import Nudges from "./Nudges.svelte";
  import { labelOf } from "./nudges";
  import NextRequest from "./NextRequest.svelte";
  import { headings, heldIn, saidElsewhere } from "./stamps";
  import StorySettings from "./StorySettings.svelte";
  import { isOn } from "./talk-starts";
  import Suggest from "../suggest/Suggest.svelte";
  import { Taste } from "../taste/taste.svelte";
  import { isNew, openWith, WORTH } from "../worth/seen.svelte";
  import { turnsOf, whyEnded } from "./turns";
  import { inWords } from "./waits";
  import { askedNarrator } from "./askedNarrator.svelte";
  import { besideCast } from "./begin";
  import { showPicture } from "../../ui/picture";
  import { uncovered } from "./uncovered.svelte";

  /** Other people in the story, who play along from their own browsers. */
  type Others = {
    /** The first button at the top, such as who plays. */
    menu: Snippet;
    /** Over the message box: what they are doing. */
    now: Snippet;
    /** Who writes for somebody, if that is one of them. */
    playedBy: (piece: string) => string | undefined;
    /** Whether those in a group are still writing. */
    waits: (group: string | null) => boolean;
    /** Whom they have met. */
    met: () => readonly string[];
    /** Whether the host reads above the message box already that the last message waits. */
    isAsked: () => boolean;
    /** What the map needs, so that all of them see the same. */
    map: () => MapOthers | undefined;
    /** The host goes on without what does not open, see `Story.goOnWithout`. */
    goOnWithout: (records: readonly string[]) => void;
    /** What asks an AI, once everybody has agreed to it. */
    asks: Asks;
    /** Called while the screen is being made, with what plays the story. */
    onopen: (playing: Playing) => void;
  };
  type Props = {
    data: Data;
    story: string;
    /** The page of its map lies over it. The reply being written goes on. */
    under?: boolean;
    others?: Others;
  };
  let { data, story: id, under = false, others }: Props = $props();

  const models = untrack(() => new Models(data));
  const pictures = untrack(() => new Pictures(data));
  const taste = untrack(() => new Taste(data));
  const playing = untrack(
    () =>
      new Playing({
        data,
        id,
        models: () => models.choices,
        deciders: () => models.deciders,
        fallback: () => models.default,
        background: () => models.wantedFor("background"),
        tuningOf: (model) => models.tuningOf(model),
        // From when it was opened to others, also before the first one is in it.
        isShared: () => others !== undefined,
        ...(!others && { taste }),
        waits: (group) => others?.waits(group) ?? false,
        speed: () => pace.speed,
        ...(others && { met: () => others.met(), mapOthers: () => others.map(), stream: others.asks.stream, decide: others.asks.decide }),
      }),
  );
  const { story, ledger, memory, places, reading: shownSoFar } = playing;
  /** What the Scribe would change and asks about first. */
  const unsure = $derived(openWith(story, (story.saved?.elsewhere.length ?? 0) > 0));
  /** Only in a story that is the user's alone. */
  const noticed = $derived(others ? null : taste.waiting);
  /** Would remember and note things, and has not been allowed to read this story. */
  const scribe = $derived(memory.asking ?? ledger.asking);
  /** Why nothing is remembered or noted at the moment. */
  const waits = $derived(memory.waits ?? ledger.waits);
  const aloud = untrack(
    () =>
      new Aloud({
        records: data,
        models: () => models,
        ...(others && { ask: others.asks.speak }),
        tale: () => {
          // What is covered again, or was heard by none of the user's own, is not read aloud either.
          const find = (id: string) => story.branch.find((line) => line.id === id && !isHidden(line));
          const { cast = [], personas = [], readers = [] } = story.saved ?? {};
          const ids = [...story.stage, ...cast.map(({ piece }) => piece), ...personas.map(({ id }) => id)];
          const people = [...new Set(ids)].map((id) => ({ id, name: story.nameOf({ character: id }) }));
          return { id, readers, people, unsure: story.unsure, find };
        },
      }),
  );
  untrack(() => others?.onopen(playing));

  const opened = playing.open();
  let problem = $state.raw(untrack(() => data.problem));
  const forget = untrack(() => data).subscribe(() => {
    problem = data.problem;
  });
  onDestroy(() => {
    forget();
    aloud.close();
    taste.close();
    models.close();
    playing.close();
    pictures.close();
  });

  let reading = $state(false);
  let compose = $state<Compose>();
  /** What the button for a suggested message says and does. */
  let suggest = $state.raw<{ label: string; onclick: () => void }>();
  /** The moment on stage, while it is not where the story stands. */
  let where = $state<string>();
  let active = $state<string>();
  /** Whose model is being chosen. */
  let choosing = $state.raw<Audience>();
  let bringing = $state(false);
  let everybody = $state(false);
  let settings = $state(false);
  let keeping = $state(false);
  let casting = $state(false);
  let looking = $state(false);
  let remembering = $state(false);
  let searching = $state(false);
  /** What `StoryLog` goes to, once for each time it is set. */
  let spot = $state.raw<{ key: string }>();
  let nudging = $state(false);
  let deleting = $state.raw<SavedMessage>();
  let hereOpen = $state(false);
  /** The move that somebody was not meant to come along with. */
  let leaving = $state.raw<Extract<Passing, { what: "moved" }>>();
  /** The message whose picture is shown or made. */
  let pictured = $state<string>();
  const picturing = $derived(pictured === undefined ? undefined : story.find(pictured));
  /** Whose page of the Ledger is open. */
  let whose = $state<string>();
  // Nobody can cut in on what they cannot see.
  $effect(() => {
    playing.covered =
      under ||
      hereOpen ||
      leaving !== undefined ||
      bringing ||
      everybody ||
      settings ||
      keeping ||
      casting ||
      looking ||
      remembering ||
      searching ||
      nudging ||
      aloud.open ||
      picturing !== undefined ||
      choosing !== undefined ||
      deleting !== undefined;
  });
  $effect(() => {
    if (story.state !== "open" || playing.writing) return;
    const last = story.branch.at(-1);
    // Under its map nobody could stop it.
    const isOut = under ? () => true : isElsewhere;
    untrack(() => aloud.came(last, isOut));
  });
  let toldOverflow = $state(false);

  const saved = $derived(story.saved);
  /** Stories from the first test version began this way, and nobody had chosen it. */
  const narratorPlaysAll = $derived(
    saved?.narrator.style === "voices_everyone" &&
      saved.cast.some(({ piece }) => piece !== saved.playing) &&
      story.branch.some(({ from }) => from === "narrator") &&
      !askedNarrator.has(story.id),
  );
  const letThemSpeak = () =>
    story.trySave([], (now) => ({ ...now, narrator: { ...now.narrator, style: besideCast().style } }));
  const hasNarrator = $derived(saved !== undefined && saved.narrator.style !== "none");
  const back = { label: "Your stories", href: address.start };

  const modelOf = (from: Speaker) =>
    saved && !isPerson(from)
      ? modelFor(saved, from, models.choices, models.default)?.model
      : undefined;

  /** Someone as the shared parts show them. The user has no face here. */
  function shown(from: Speaker, model = modelOf(from)?.name): Shown {
    if (from === "outside") return outside(model);
    if (from === "narrator") return { id: "narrator", name: "Narrator", narrator: true, model };
    const piece = story.pieces.get(speakerId(from));
    return {
      id: speakerId(from),
      name: story.nameOf(from),
      accent: piece?.accent ?? undefined,
      src: pictures.src(piece?.picture),
      model,
      player: others?.playedBy(speakerId(from)),
    };
  }
  /** Several of the user's own are in the story, so the words need their name. */
  const several = $derived((saved?.personas ?? []).filter(({ kind }) => kind !== "player").length > 1);
  const writer = ({ from, model, name }: SavedMessage): Shown | undefined => {
    if (isPerson(from)) {
      // Whoever else the user played stands there like one of the others.
      const isYou = from.persona === saved?.playing;
      return isYou ? undefined : { ...shown(from), name: name || story.nameOf(from) };
    }
    const known = model && models.choices.find(({ ref }) => sameModel(ref, model));
    const who = shown(from, model ? (known?.name ?? model.model) : undefined);
    // The name on a message stays when the character is renamed.
    return name && typeof from === "object" ? { ...who, name } : who;
  };

  /** The user's own who stand by. No AI writes for them. */
  const quiet = $derived(
    (saved?.personas ?? []).filter(({ id }) => saved && meanwhileOf(saved, id) === "stands_by"),
  );
  const isQuiet = (piece: string) => quiet.some(({ id }) => id === piece);
  const cast = $derived(
    story.stage.map((piece) => shown(isQuiet(piece) ? { persona: piece } : { character: piece })),
  );
  /** Someone as the Ledger shows them, the user included. */
  function face(id: string): Shown {
    if (id !== saved?.playing) return { ...shown({ character: id }), model: undefined };
    const { persona } = story;
    return {
      id: YOU,
      name: persona?.name ?? "You",
      accent: persona?.accent ?? undefined,
      src: pictures.src(persona?.picture),
    };
  }
  function openLedger(who?: string) {
    whose = who === saved?.playing ? YOU : who;
    keeping = true;
    // What they look at is then up to the last message.
    void ledger.read(true);
  }
  const offStage = $derived(
    (story.roleplay?.cast ?? [])
      .filter(({ piece, place }) => place !== "stage" && piece !== saved?.playing)
      .map(({ piece }) => shown({ character: piece })),
  );
  const newest = $derived(story.branch.at(-1));
  const happened = $derived(
    newest && saved && !isCovered(saved)(newest) ? whatHappened(story, newest) : undefined,
  );
  const called_for = $derived(
    offStage.length > 0 ? calledFor(story).map((id) => ({ id, name: shown({ character: id }).name })) : [],
  );
  $effect(() => {
    const all = bringing || everybody || hereOpen;
    const ids = all ? (story.roleplay?.cast ?? []).map(({ piece }) => piece) : story.stage;
    const own = hereOpen ? [story.persona?.picture] : [];
    pictures.want([saved?.picture, ...own, ...ids.map((one) => story.pieces.get(one)?.picture)]);
  });

  // The page takes the colours of the story's picture, and gives them back after it.
  $effect(() => void showPicture(pictures.src(saved?.picture)));
  onDestroy(() => void showPicture(undefined));

  // The reply being written stands at the end until it is saved under its id.
  const lines = $derived.by(() => {
    const now = playing.writing ?? playing.unkept?.writing;
    // Another version takes the place of the reply and of what came after it.
    const from = now ? story.branch.findIndex((message) => message.after === now.after) : -1;
    const isThere = story.branch[from]?.id === now?.id;
    const stays = from < 0 || isThere ? story.branch : story.branch.slice(0, from);
    // What no AI is sent is not part of what is played, but can be found again.
    const kept = stays.filter((message) => !(reading ? isDeleted(message) : message.hidden));
    if (!now || now.coming || isThere) return kept;
    const { id, aside, model, present } = now;
    const line = { id, from: now.from, name: "", text: "", out_of_character: aside, model: model.ref, present };
    return [...kept, line as SavedMessage];
  });
  /** What happened without whom the user plays is covered, and in a row it is one. */
  const isElsewhere = $derived(saved && !uncovered.always ? isCovered(saved) : () => false);
  const steps = (all: readonly SavedMessage[]) => inSteps(all, isElsewhere);
  const headed = $derived(
    reading && saved ? headings(saved, story.branch, steps(lines)) : new Map<string, string>(),
  );
  /** The steps that the user has uncovered, by their first message. */
  let uncoveredSteps = $state.raw<ReadonlySet<string>>(new Set());
  function uncover(id: string, open: boolean) {
    const others = [...uncoveredSteps].filter((one) => one !== id);
    uncoveredSteps = new Set(open ? [...others, id] : others);
  }
  const openedLines = $derived(
    new Set(
      steps(lines)
        .filter(({ id }) => uncoveredSteps.has(id))
        .flatMap((one) => one.lines.map(({ id }) => id)),
    ),
  );
  /** Whether a message is covered on the screen right now. */
  const isHidden = (line: SavedMessage) => isElsewhere(line) && !openedLines.has(line.id);
  const textOf = (line: SavedMessage) => {
    const now = [playing.writing, playing.unkept?.writing].find((one) => one?.id === line.id);
    return shownSoFar.textOf(line.id, now?.text ?? line.text);
  };
  /** Its words are still coming, from the AI or onto the screen. */
  const isArriving = ({ id }: SavedMessage) => id === playing.writing?.id || shownSoFar.isAppearing(id);
  /** What came of the newest reply is not told before its words. */
  const isTold = $derived(newest === undefined || !shownSoFar.isAppearing(newest.id));
  const showAll = (line: SavedMessage) =>
    shownSoFar.isAppearing(line.id) ? () => shownSoFar.all() : undefined;

  // On stage: the story, and what was last said about it until it goes on.
  const told = $derived(lines.findLastIndex((line) => !line.out_of_character));
  const beats = $derived(steps(lines.filter((line, index) => !line.out_of_character || index > told)));
  /** Where the story stands on stage. With others it is the newest that whom the user plays
   * was there for. What happens elsewhere stays one step on, and takes nobody away from
   * what they are answering. */
  const front = $derived(
    others ? Math.max(beats.findLastIndex(({ covered }) => !covered), 0) : beats.length - 1,
  );
  const at = $derived.by(() => {
    const found = where ? beats.findIndex(({ lines }) => lines.some(({ id }) => id === where)) : -1;
    return found < 0 ? front : found;
  });
  const step = $derived(beats[at]);
  const beat = $derived(step && !step.covered ? step.lines[0] : undefined);
  // The top names the place of whom the user plays. A message can be from another one.
  const held = $derived(reading || !saved ? undefined : heldIn(saved, story.branch));
  // An id and not the reply itself, which changes with every word that arrives.
  const writtenIn = $derived.by(() => {
    const now = playing.writing ?? playing.unkept?.writing;
    return now && saved && beat?.id === now.id ? groupThatHeard(saved, now) : null;
  });
  const writtenAt = $derived(
    writtenIn !== null && saved?.stamps === "shown" ? story.stampIn(writtenIn) : undefined,
  );
  const saidAt = $derived(
    beat && !beat.out_of_character
      ? saidElsewhere(held?.get(beat.id) ?? writtenAt, story.stamp)
      : undefined,
  );
  const lit = $derived.by(() => {
    const last = reading ? steps(lines.slice(-1))[0] : step;
    const from = last?.covered ? undefined : last?.lines[0].from;
    return from && !isPerson(from) ? speakerId(from) : undefined;
  });

  function turnTo(index: number) {
    where = index === front ? undefined : beats[index]!.id;
  }

  const nameById = (id: string) => story.nameOf({ persona: id });
  /** One of the user's own who stands by, and whom somebody spoke to. */
  const asked = $derived.by(() => {
    const why = playing.ended?.why;
    if (typeof why !== "object" || why.stands_by === saved?.playing) return undefined;
    // Whoever plays them sees it on their own screen.
    if (others?.playedBy(why.stands_by)) return undefined;
    const from = story.branch.findLast((line) => !line.hidden && !line.out_of_character)?.from;
    return from && { id: why.stands_by, from: story.nameOf(from) };
  });

  const called = $derived(playing.chosen && speakerId(playing.chosen));
  /** The number beside Stop, for more than one reply. */
  const counted = $derived.by(() => {
    const { stretch, paused, mine, usual } = playing;
    const writing = playing.writing ?? playing.coming;
    if (!stretch || stretch.talk === 1 || (stretch.talk === null && usual === 1)) return undefined;
    return {
      at: stretch.ids.length + (writing || paused || mine ? 0 : 1),
      of: stretch.talk === null ? usual : undefined,
      paused: paused || mine,
      busy: writing !== undefined,
    };
  });
  /** What to say while the user waits for the answer to what they wrote. */
  function waitOf(now: Playing["coming"]): string | undefined {
    if (!now?.usual || now.text) return undefined;
    const usually = inWords(now.usual);
    return now.late ? "This takes longer than usual." : usually && `Usually about ${usually}.`;
  }
  const byTurns = $derived(saved?.turns.order === "list" ? story.stage : undefined);

  const usual = $derived(readerKey(story.usualReader));
  const readers = $derived([
    ...(hasNarrator ? [{ value: "narrator", label: "The narrator" }] : []),
    { value: "everyone", label: "Everyone" },
    ...cast
      .filter(({ id }) => !isQuiet(id))
      .map(({ id, name }) => ({ value: id, label: name })),
    { value: "outside", label: "Nobody else" },
  ]);
  function readerKey(reader: MessageReader): string {
    if (reader === "everyone") return reader;
    return typeof reader.only === "string" ? reader.only : reader.only.character;
  }
  function readerOf(key: string): MessageReader {
    if (key === "everyone") return key;
    return { only: key === "narrator" || key === "outside" ? key : { character: key } };
  }
  function reads(reader: MessageReader): string {
    const key = readerKey(reader);
    if (key === "everyone") return "everyone in the scene reads it";
    if (key === "outside") return "nobody else reads it";
    if (key === "narrator") return "the narrator reads it too";
    return `${story.nameOf({ character: key })} reads it too`;
  }

  const voiceOf = (id: string): Audience => 
    id === "narrator" || id === "outside" ? id : { character: id };
  const possessive = (from: Audience) => `${story.nameOf(from)}’s AI`;

  /** Who could write the next reply, the likeliest first. */
  function voices(): Shown[] {
    const last = story.branch.findLast((line) => !isPerson(line.from) && !line.out_of_character);
    const likely = playing.soon ?? playing.chosen ?? last?.from;
    const all = [...cast, ...(hasNarrator ? [shown("narrator")] : []), shown("outside")];
    const first = likely && all.find(({ id }) => id === speakerId(likely));
    return first ? [first, ...all.filter((one) => one !== first)] : all;
  }

  function pictureOf({ id, picture }: SavedMessage) {
    const src = picture && pictures.show(picture.picture);
    if (!src) return undefined;
    return { src, alt: picture.description || "no description", onopen: () => (pictured = id) };
  }

  /** Goes to a message of the branch. On stage, unless it is not part of what is played. */
  function show({ id, hidden, out_of_character }: SavedMessage) {
    active = id;
    // At the newest it stays there while the story goes on.
    where = beats[front]?.lines.some((line) => line.id === id) ? undefined : id;
    reading ||= hidden || out_of_character !== null;
    const its = steps(lines).find((one) => one.lines.some((line) => line.id === id));
    spot = reading ? { key: its?.id ?? id } : undefined;
  }

  function send() {
    where = undefined;
    void playing.send(playing.aside ? readerOf(playing.picked ?? usual) : undefined);
  }
  /** Puts it in the message box. The scene moves once that is sent. */
  function goTo(place: string) {
    playing.aside = false;
    where = undefined;
    playing.draft = places.goTo(place, playing.draft);
  }
  $effect(() => {
    if (!under) return;
    untrack(() => aloud.stop());
    hereOpen = bringing = everybody = settings = keeping = casting = aloud.open = false;
    looking = remembering = nudging = false;
    leaving = choosing = deleting = pictured = undefined;
  });
  $effect(() => {
    if (under || story.state !== "open") return;
    const place = journey.take(id);
    if (place) untrack(() => goTo(place));
  });
  const nameIn = (piece: string) => story.nameOf({ character: piece });
  const passed = (one: Passing): string => {
    if (one.what === "split") {
      return "Your AI plays one place after the other now. That costs more and takes longer.";
    }
    if (one.what === "waits") {
      const place = places.elsewhere(one);
      return `${nameIn(one.who)} is ${place ? `at ${placeInWords(place)}` : "here"} too.`;
    }
    if (one.what === "went") return `${nameIn(one.who)} leaves.`;
    if (one.what === "stayed") return `${nameIn(one.who)} stays behind.`;
    if (one.what === "came") {
      const present = story.find(one.message)?.present;
      // Whoever came in with a reply has heard the whole of it, also what was said before.
      const heard = typeof present === "object" && present.known.includes(one.who);
      return `${nameIn(one.who)} is here${heard ? " and has heard this reply" : ""}.`;
    }
    if (one.what === "met") {
      return `${inOneLine(one.people.map(nameIn))} ${one.people.length > 1 ? "are" : "is"} here.`;
    }
    if (one.what === "left") {
      return `${nameIn(one.who)} leaves${one.to ? ` for ${placeInWords(one.to)}` : ""}.`;
    }
    const names = places.company.map(nameIn);
    const others = names.length ? `, with ${inOneLine(names)}` : "";
    return `You are at ${placeInWords(one.place)} now${others}.`;
  };
  function goOnWithout() {
    others?.goOnWithout(story.goOnWithout());
    if (["unsure", "arriving"].includes(playing.failure?.problem ?? "")) playing.retry();
  }

  function talk() {
    where = undefined;
    playing.talk();
  }
  function call(id: string) {
    where = undefined;
    playing.call(voiceOf(id));
  }
  function rewrite(line: SavedMessage, length?: "shorter" | "longer") {
    where = undefined;
    void playing.rewrite(line, length);
  }
  function edit(line: SavedMessage, text: string) {
    if (text.trim()) void story.edit(line.id, text.trim());
    else deleting = line;
  }
  async function copy(words: string) {
    await navigator.clipboard.writeText(words);
    toast("Copied");
  }
</script>

{#snippet place()}
  <Stamp
    {...story.stamp!}
    onchange={(stamp) => story.correctStamp(stamp)}
    onplace={places.on && places.map.maps.state !== "opening" ? () => (hereOpen = true) : undefined}
  />
{/snippet}

{#snippet menu()}
  {@render others?.menu()}
  {#if !several}
    <IconButton
      icon="person"
      label="You play {story.persona?.name ?? 'nobody'}"
      aria-haspopup="dialog"
      onclick={() => (casting = true)}
    />
  {/if}
  {#if ledger.on}
    <IconButton icon="book" label="Ledger" aria-haspopup="dialog" onclick={() => openLedger()} />
  {/if}
  <IconButton
    icon="memory"
    label="What is remembered"
    aria-haspopup="dialog"
    onclick={() => (remembering = true)}
  />
  <IconButton
    icon="more"
    label="Turns and settings"
    dot={isNew(noticed, unsure) ? WORTH : undefined}
    aria-haspopup="dialog"
    onclick={() => (settings = true)}
  />
{/snippet}

{#snippet nudge()}
  <IconButton
    icon="idea"
    label="Nudge the next reply"
    aria-haspopup="dialog"
    onclick={() => (nudging = true)}
  />
{/snippet}

{#snippet after()}
  <AloudNote {aloud} />
  {#if playing.push}
    <StoryNote
      text="For the next reply: {labelOf(playing.push)}."
      action={{ label: "Undo", onclick: () => (playing.push = undefined) }}
    />
  {/if}
  {#each isTold ? places.news : [] as one (one)}
    {#if one.what === "moved"}
      <StoryNote
        text={passed(one)}
        action={places.couldStay(one).length > 0
          ? {
              label: saved?.may_split ? `Stay at ${placeInWords(one.before.place)}` : "Leave somebody behind",
              onclick: () => (leaving = one),
            }
          : undefined}
        also={{ label: "That’s wrong", onclick: () => void places.notMoved(one) }}
      />
    {:else if one.what === "split"}
      <StoryNote text={passed(one)} />
    {:else if one.what === "waits"}
      <StoryNote
        text={passed(one)}
        action={{ label: `Bring in ${nameIn(one.who)}`, onclick: () => void places.letIn(one) }}
      />
    {:else}
      <StoryNote
        text={passed(one)}
        action={places.canUndo(one) ? { label: "Not yet", onclick: () => void places.notYet(one) } : undefined}
      />
    {/if}
  {/each}
  {#if happened && isTold}<StoryNote text={happened} action={{ label: "Events", onclick: () => (settings = true) }} />{/if}
  {#each isTold ? called_for : [] as { id, name } (id)}
    <StoryNote text="{name} was called." action={{ label: `Bring in ${name}`, onclick: () => story.bring(id) }} />
  {/each}
  {#if ledger.news.length > 0 && isTold}
    <LedgerNews
      news={ledger.news.map(({ text }) => text)}
      onopen={() => openLedger(ledger.news[0]?.whose)}
    />
  {/if}
  {#if playing.catchingUp}
    <StoryNote
      text="Remembering what happened so far."
      action={{ label: "Answer first", onclick: () => playing.answerFirst() }}
    />
  {:else if playing.upNext && isTold && !playing.coming?.slow}
    {const { chosen } = $derived(playing)}
    <NextUp
      who={shown(playing.upNext)}
      seconds={playing.here.soonIn}
      thinking={!playing.soon && !playing.coming?.text}
      held={!playing.coming?.first && playing.draft.trim() !== ""}
      ongo={playing.soon || playing.coming?.text ? () => playing.goAhead() : undefined}
      paused={!playing.coming?.first && (playing.paused || playing.covered)}
      yours={!playing.coming?.first && playing.mine}
      wait={waitOf(playing.coming)}
      onundo={chosen ? () => playing.call(chosen) : undefined}
    />
  {:else if playing.writing?.slow}
    {const { from } = $derived(playing.writing)}
    <StoryNote
      text="{possessive(from)} is still reading."
      action={{ label: "Use another model", onclick: () => (choosing = from) }}
    />
  {:else if playing.failure}
    {const { task, why, detail } = $derived(playing.failure)}
    <StoryNote
      text="{task ? `${possessive(task.speaker)} did not reply. ` : ''}{why}"
      action={{ label: "Try again", onclick: () => playing.retry() }}
      also={task && { label: "Use another model", onclick: () => (choosing = task.speaker) }}
    />
    {#if detail}<StoryNote text="The service said: {detail}" />{/if}
  {:else if playing.ended && saved && isTold}
    {const { ids, talk: talked } = $derived(playing.ended)}
    <StoryNote
      text={whyEnded(playing.ended, saved.turns.order, nameById)}
      action={talked ? { label: "Keep going", onclick: talk } : undefined}
      also={playing.canTakeBack
        ? {
            label: ids.length === 1 ? "Take it back" : `Take back all ${ids.length}`,
            onclick: () => playing.takeBack(),
          }
        : undefined}
    />
  {:else if playing.unanswered && !others?.isAsked()}
    <StoryNote
      text="Nobody has answered yet."
      action={{ label: "Ask for a reply", onclick: () => playing.answer() }}
    />
  {/if}
  {#if playing.unkept}
    <Notice look="problem" title="This reply is not saved">
      <p>{playing.unkept.why} It is gone once you go on or leave.</p>
      <Button onclick={() => playing.keepReply()}>Try saving again</Button>
    </Notice>
  {/if}
  {#if playing.unfinished}
    <StoryNote
      text={playing.unfinished.ended === "too_long"
        ? "This reply reached the length limit."
        : "This reply broke off."}
      action={{ label: "Finish this reply", onclick: () => playing.finishReply() }}
    />
  {/if}
  {#if story.goesOn && !playing.stretch}
    <StoryNote
      text="The story went on from here before."
      action={{ label: "Show how", onclick: () => playing.goOn() }}
    />
  {/if}
  {#if playing.standIn}
    <StoryNote
      text="The model chosen for {story.nameOf(playing.standIn.speaker)} is no longer there, so {playing.standIn.model} writes instead."
    />
  {/if}
  {#if scribe && !playing.asking}
    <StoryNote
      text="{scribe.name}, run by {scribe.service}, would read this story to remember it. You have not allowed that."
      action={{
        label: "Allow for this story",
        onclick: () => void memory.allow().then(() => ledger.allow()),
      }}
      also={{ label: "Pick another", onclick: () => (remembering = true) }}
    />
  {/if}
  {#if playing.director.asking && !playing.asking}
    {const { name, service, ref } = $derived(playing.director.asking)}
    <StoryNote
      text="{name}, run by {service}, would read along to pick who speaks next. You have not allowed that."
      action={{ label: "Allow for this story", onclick: () => void story.allow(ref) }}
      also={{ label: "Pick another", onclick: () => (settings = true) }}
    />
  {/if}
  {#if waits}
    <StoryNote
      text="{SCRIBE} is waiting. {waits} What is new is read once it works again."
      action={{ label: "Pick another", onclick: () => (remembering = true) }}
    />
  {/if}
  {#if playing.director.waits}
    <StoryNote
      text="The scene director is waiting. {playing.director.waits} Until then your turn order decides."
      action={{ label: "Pick another", onclick: () => (settings = true) }}
    />
  {/if}
  {#if playing.overflows && !toldOverflow}
    <StoryNote
      text="This story has grown long. Its oldest messages are no longer sent to the AI."
      action={{ label: "All right", onclick: () => (toldOverflow = true) }}
    />
  {/if}
  {#if narratorPlaysAll}
    <Notice title="The narrator plays everyone in this story">
      <p>The characters don't answer for themselves. You can change this later on the story's page.</p>
      <div class="answers">
        <Button small onclick={letThemSpeak}>Let them speak for themselves</Button>
        <Button small look="plain" onclick={() => askedNarrator.add(story.id)}>Keep it this way</Button>
      </div>
    </Notice>
  {/if}
  <SyncNotice {data} {problem} />
  {#if story.damaged.length > 0}
    <Notice look="warning" title="Something does not open any more">
      {story.damaged.join(", ")}. No AI is told about it.
      {#if story.limitsUnknown}
        One of them is a persona of yours, so the AI does not know the limits you set there.
      {/if}
    </Notice>
  {/if}
  {#if story.arriving}
    <Notice title="This story is still arriving">
      What you changed in it may rest on a message that is not here yet. No AI is asked before that.
    </Notice>
  {:else if story.unsure}
    <Notice look="warning" title="A change of yours does not open">
      <p>
        Something is different in this story, and this device cannot read what, or a message that it
        rests on is missing. An AI could be told
        what you have hidden here, so none is asked for now. Another device may still open it.
      </p>
      <Button small onclick={goOnWithout}>Go on without the change</Button>
    </Notice>
  {/if}
  {#if story.unsaved}<Notice look="problem">{story.unsaved}</Notice>{/if}
{/snippet}

{#snippet message(line: SavedMessage)}
  {const versions = $derived(story.versions(line))}
  {const who = $derived(writer(line))}
  <Message
    {who}
    name={several ? line.name || undefined : undefined}
    text={textOf(line)}
    aside={line.out_of_character ? { readers: reads(line.out_of_character.reader) } : undefined}
    mark={markText(line.mark)}
    hidden={line.hidden}
    picture={pictureOf(line)}
    writing={isArriving(line)}
    onall={showAll(line)}
    active={line.id === (active ?? lines.at(-1)?.id)}
    onpick={() => (active = line.id)}
    onmodel={who && (() => (choosing = voiceOf(who.id)))}
    versions={{ at: versions.findIndex(({ id }) => id === line.id) + 1, count: versions.length }}
    onversion={(to) => playing.flip(line, to)}
    onedit={(text) => edit(line, text)}
    oncopy={copy}
  >
    {#snippet tools()}
      <MessageTools
        {playing}
        {aloud}
        message={line}
        newest={line.id === story.branch.at(-1)?.id}
        onpicture={() => (pictured = line.id)}
        ondelete={() => (deleting = line)}
      />
      {#if line.id === story.branch.at(-1)?.id}{@render nudge()}{/if}
    {/snippet}
  </Message>
{/snippet}

{#snippet elsewhere(id: string, inside: readonly SavedMessage[])}
  <Covered
    persona={story.persona?.name ?? "You"}
    count={inside.length}
    bind:open={() => uncoveredSteps.has(id), (open) => uncover(id, open)}
  >
    {#each inside as line (line.id)}{@render message(line)}{/each}
  </Covered>
{/snippet}

{#snippet again()}
  {#if beat && !isPerson(beat.from) && !isArriving(beat)}
    <Rewrite onwrite={(length) => rewrite(beat!, length === "same" ? undefined : length)} />
  {/if}
  {#if at === front}{@render nudge()}{/if}
  {#if beat && !isArriving(beat)}
    {const { id } = $derived(beat)}
    <ReadAloud {aloud} line={lineOf(beat)} />
    <IconButton
      icon="picture"
      label={beat.picture ? "See the picture" : "Picture of this moment"}
      aria-haspopup="dialog"
      onclick={() => (pictured = id)}
    />
  {/if}
{/snippet}

{#snippet write()}
  {#if asked}
    <AsksYou
      from={asked.from}
      to={{ ...shown({ persona: asked.id }) }}
      onanswer={() => void playing.play(asked.id)}
    />
  {/if}
  {#if places.going && !playing.aside}
    {const { place, stays } = $derived(places.going)}
    <GoingTo
      place={placeInWords(place)}
      people={places.company.map((one) => ({
        ...shown({ character: one }),
        comes: !stays.includes(one),
      }))}
      onchange={(who, comes) => places.take(who, comes)}
      onstay={() => (playing.draft = places.stay(playing.draft))}
    />
  {/if}
  {@render others?.now()}
  <Suggest {playing} {models} aside={playing.aside} bind:offer={suggest} onback={() => compose?.back()} />
  <Compose
    bind:this={compose}
    bind:text={playing.draft}
    bind:aside={playing.aside}
    bind:reader={() => playing.picked ?? usual, (to) => (playing.picked = to)}
    {readers}
    next={playing.chosen && playing.soon !== playing.chosen ? shown(playing.chosen).name : undefined}
    onanyone={() => playing.chosen && playing.call(playing.chosen)}
    onsend={send}
    onstop={playing.stretch ? () => playing.stop() : undefined}
    ontalk={playing.stretch ? undefined : talk}
    talk={counted}
    onpause={() => playing.hold()}
    helper={NAME}
    onhelper={() => (opener.open = true)}
    mine={{ next: playing.mine, onclick: () => (playing.mine = true) }}
    narrator={hasNarrator && saved?.narrator.style !== "voices_everyone"
      ? { name: "narrator", next: called === "narrator", onclick: () => call("narrator") }
      : undefined}
    {suggest}
    turns={{
      label: orderNames[turnsOf(saved?.turns.order ?? "natural")],
      onclick: () => (settings = true),
    }}
    playing={several && story.persona
      ? { ...shown({ persona: story.persona.id }), onclick: () => (casting = true) }
      : undefined}
  />
{/snippet}

<!-- Nothing is asked for while nobody is looking. -->
<svelte:document onvisibilitychange={() => document.hidden && playing.away()} />

<!-- Under its map nothing of it stands on the page. An open window would keep the
     whole page from being used, also after the browser's way back. -->
{#if !under}
  {#await opened}
    <p class="quiet" role="status">Opening…</p>
  {:then}
    {#if story.state === "open" && saved && reading}
      <ReadBack
        title={saved.name}
        {back}
        src={pictures.src(saved.picture)}
        stamp={saved.stamps === "shown" && story.stamp ? place : undefined}
        cast={hasNarrator ? [...cast, shown("narrator")] : cast}
        {menu}
        {lit}
        {called}
        oncall={call}
        onmodel={(id) => (choosing = voiceOf(id))}
        onbring={() => (bringing = true)}
        onscene={() => {
          reading = false;
          spot = undefined;
        }}
        {write}
      >
        <StoryLog items={steps(lines)} key={({ id }) => id} at={spot}>
          {#snippet top()}
            {#if !story.whole}<StoryNote text="Something before this has not arrived or cannot be read." />{/if}
          {/snippet}
          {#snippet row({ id, lines: inside, covered })}
            {#if covered}
              {@render elsewhere(id, inside)}
            {:else}
              {const said = $derived(headed.get(id))}
              {#if said}<StoryNote text={said} />{/if}
              {@render message(inside[0])}
            {/if}
          {/snippet}
          {#snippet end()}<div role="status">{@render after()}</div>{/snippet}
        </StoryLog>
      </ReadBack>
    {:else if story.state === "open" && saved}
      <Stage
        title={saved.name}
        {back}
        src={pictures.src(saved.picture)}
        stamp={saved.stamps === "shown" && story.stamp ? place : undefined}
        {cast}
        {menu}
        {lit}
        soon={playing.upNext && speakerId(playing.upNext)}
        {called}
        order={byTurns}
        oncall={call}
        onmore={() => (everybody = true)}
        {write}
      >
        {#if step?.covered}
          <div class="elsewhere">
            {@render elsewhere(step.id, step.lines)}
            <div class="below">
              <div class="steps">
                <Button small icon="list" onclick={() => (reading = true)}>Read back</Button>
                <span class="gap"></span>
                <IconButton icon="back" label="Earlier" disabled={at === 0} onclick={() => turnTo(at - 1)} />
                <span>{at + 1} of {beats.length}</span>
                <IconButton
                  icon="next"
                  label="Later"
                  disabled={at === beats.length - 1}
                  onclick={() => turnTo(at + 1)}
                />
              </div>
              {#if at >= front}{@render after()}{/if}
            </div>
          </div>
        {:else if beat}
          {const who = $derived(writer(beat))}
          <Said
            {who}
            where={saidAt}
            text={textOf(beat)}
            aside={beat.out_of_character ? reads(beat.out_of_character.reader) : undefined}
            writing={isArriving(beat)}
            onall={showAll(beat)}
            at={at + 1}
            count={beats.length}
            onat={(to) => turnTo(to - 1)}
            onread={() => (reading = true)}
            onmodel={who && (() => (choosing = voiceOf(who.id)))}
            oncopy={copy}
            after={at >= front ? after : undefined}
            tools={again}
          />
        {:else}
          <div class="unsaid">
            {#if saved.newest === null}<WaysToBegin {story} />{/if}
            <StoryNote text="Nothing has been said yet. Write the first line, or tap someone to begin." />
            {@render after()}
          </div>
        {/if}
      </Stage>
    {:else if story.state !== "closed"}
      <div class="quiet">
        {#if story.state === "newer"}
          <Notice look="warning" title="This story needs a newer page">
            It was changed with a newer version of InnKeeper. Reload the page to open it.
          </Notice>
        {:else if story.state === "damaged"}
          <Notice look="problem" title="This story cannot be opened">
            What is stored for it does not open. Nothing was changed.
          </Notice>
        {:else if story.state === "unknown"}
          <Notice look="warning" title="This story is not on this device yet">
            The server could not be reached to look for it. It opens by itself once it is here.
          </Notice>
        {:else}
          <Notice title="This story is gone">It was deleted, perhaps on another device.</Notice>
        {/if}
        <div><Button look="main" href={address.start}>Your stories</Button></div>
      </div>
    {/if}
  {:catch}
    <div class="quiet">
      <Notice look="problem" title="This story could not be opened">Reload the page to try again.</Notice>
    </div>
  {/await}

  <AllowReader
    {playing}
    choosing={choosing !== undefined}
    onother={(voice) => (choosing = voice)}
  />
  <ChooseModel
    {playing}
    models={models.choices}
    voice={choosing ?? (playing.modelless && "everyone")}
    now={choosing && modelOf(choosing)}
    onclose={() => {
      choosing = undefined;
      if (playing.modelless) playing.decline();
    }}
  />
  <DeleteMessage {playing} bind:message={deleting} />
  <Dialog title="Turns and settings" side bind:open={settings}>
    {#if saved}
      {#if noticed || unsure.length > 0}
        <div><Button icon="star" href={address.worth(story.id)}>Worth a look</Button></div>
      {/if}
      <div>
        <Button
          icon="search"
          onclick={() => {
            settings = false;
            searching = true;
          }}>Search this story</Button
        >
      </div>
      <StorySettings
        {playing}
        {saved}
        {cast}
        shared={others !== undefined}
        models={[...models.choices, ...models.deciders, ...models.painters]}
        deciders={models.deciders}
        writers={models.choices}
      />
      <div class="look">
        <Button
          icon="sound"
          onclick={() => {
            settings = false;
            aloud.open = true;
          }}>Voices</Button
        >
        <!-- Only once there is such a page. -->
        {#if screens.write}
          <Button icon="edit" href={address.write(story.id)}>Change the story and its people</Button>
        {/if}
        {#if screens.map && saved.map.on}
          <Button icon="place" href={address.map(story.id)}>Map</Button>
        {/if}
        {#if screens.together}
          <Button icon="people" href={address.together(story.id)}>Play it with others</Button>
        {/if}
        <Button
          icon="show"
          onclick={() => {
            settings = false;
            looking = true;
          }}>What will be sent</Button
        >
      </div>
    {/if}
  </Dialog>
  <SearchStory
    {data}
    {story}
    bind:open={searching}
    onshow={show}
    onflip={(message, at) => playing.flip(message, at)}
    covered={isHidden}
    shared={others !== undefined}
  />
  <Dialog title="What will be sent" wide bind:open={looking}>
    {#if looking}<NextRequest {playing} voices={voices()} />{/if}
  </Dialog>
  <Personas
    {data}
    {playing}
    bind:open={casting}
    face={(id) => shown({ persona: id })}
    modelOf={(id) => modelOf({ character: id })?.name}
  />
  {#if picturing}
    <PictureOfMessage
      {data}
      {playing}
      {models}
      {pictures}
      message={picturing}
      asks={others?.asks}
      onclose={() => (pictured = undefined)}
    />
  {/if}
  <Nudges {playing} bind:open={nudging} />
  <HereSheet
    {playing}
    bind:open={hereOpen}
    face={(piece) => shown(piece === saved?.playing ? { persona: piece } : { character: piece })}
    ongo={goTo}
  />
  <LeaveBehind {places} bind:move={leaving} face={(piece) => shown({ character: piece })} />
  <VoicesPage {aloud} onallow={(service) => story.allow(service)} shared={others && "host"} />
  <Dialog title="Ledger" wide bind:open={keeping} onclose={() => ledger.looked()}>
    {#if keeping}
      {#if ledger.asking}
        <Notice title="Not kept yet">
          <p>
            {ledger.asking.name}, run by {ledger.asking.service}, would have to read the whole story to
            keep this. You have not allowed that.
          </p>
          <Button onclick={() => ledger.allow()}>Allow for this story</Button>
        </Notice>
      {/if}
      {#if ledger.hasGivenUp}
        <Notice look="warning" title="One part could not be read">
          <p>{SCRIBE} got no answer that makes sense from its AI. Nothing in the story is lost, only not noted here.</p>
          <Button small onclick={() => ledger.readAgain()}>Read it again</Button>
        </Notice>
      {/if}
      {#if ledger.problem}<Notice look="problem">{ledger.problem}</Notice>{/if}
      <Ledger
        pages={ledger.pages(face)}
        moods={(who) => (!story.saved || !isOn(story.saved, "moods") ? [] : moodSuggestions(story.pieces.get(who === YOU ? story.saved!.playing : who)?.age))}
        bind:open={whose}
        onchange={(who, line) => ledger.change(who, line)}
        onremove={(who, line) => {
          void ledger.remove(who, line);
          toast(`${line.name} is removed`, () => void ledger.restore(who, line.name));
        }}
        onallow={(who, name) => ledger.restore(who, name)}
        onoutfit={(who, outfit) => ledger.saveOutfit(who, outfit)}
      />
    {/if}
  </Dialog>
  <Dialog title="What is remembered" wide bind:open={remembering}>
    {#if remembering && saved}
      <MemoryScreen
        {memory}
        {story}
        {saved}
        people={(story.roleplay ?? saved).cast.map(({ piece }) => shown({ character: piece }))}
        models={models.choices}
      usual={models.wantedFor("background")
        ? (models.forJob("background")?.name ?? "not there any more")
        : undefined}
        onopen={(message) => {
          remembering = false;
          active = message;
          // On stage, unless it is not part of what is played.
          where = message;
          reading = story.find(message)?.hidden ?? false;
        }}
      />
    {/if}
  </Dialog>
  <Dialog title="Bring in someone" side bind:open={bringing}>
    {#if offStage.length}
      <WholeCast
        cast={offStage}
        oncall={(id) => {
          bringing = false;
          void story.bring(id);
        }}
      />
    {:else}<p>Everyone in this story is already here.</p>{/if}
  </Dialog>
  <Dialog title="Everyone in the scene" side bind:open={everybody}>
    <WholeCast
      {cast}
      {lit}
      {called}
      oncall={(id) => {
        everybody = false;
        call(id);
      }}
    />
  </Dialog>
{/if}

<style>
  .answers {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
  }
  .unsaid {
    color: var(--ink);
    width: 100%;
    max-width: 820px;
    margin-inline: auto;
    padding-inline: 16px;
  }
  .elsewhere {
    display: grid;
    gap: 10px;
    width: min(820px, 100% - 44px);
    max-height: 60vh;
    margin: 0 auto 8px;
    overflow-y: auto;
  }
  /* Over the picture, like the words of any other moment. */
  .below {
    padding: 6px 14px;
    border-radius: var(--r);
    background: var(--glass);
  }
  .steps {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 8px;
  }
  .gap {
    flex: 1;
  }
  .look {
    margin-top: 18px;
  }
  .quiet {
    display: grid;
    gap: 16px;
    max-width: 60ch;
    padding: 24px;
  }
</style>
