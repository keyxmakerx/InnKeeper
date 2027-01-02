<script lang="ts">
  import { onDestroy, type Snippet, untrack } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { typedOutOfCharacter } from "../../engine";
  import type { Audience } from "../../protocol/Audience";
  import type { MessageReader } from "../../protocol/MessageReader";
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import type { Speaker } from "../../protocol/Speaker";
  import type { StoryColours } from "../../protocol/StoryColours";
  import AsksYou from "../../ui/AsksYou.svelte";
  import Answers from "../../ui/Answers.svelte";
  import Button from "../../ui/Button.svelte";
  import { outside, type Speaker as Shown } from "../../ui/cast";
  import Covered from "../../ui/Covered.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Company from "../../ui/Company.svelte";
  import GoingTo from "../../ui/GoingTo.svelte";
  import Message from "../../ui/Message.svelte";
  import Ledger from "../../ui/Ledger.svelte";
  import { lineNames, wears } from "../../ui/ledger";
  import LedgerNews from "../../ui/LedgerNews.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import NextUp from "../../ui/NextUp.svelte";
  import Notice from "../../ui/Notice.svelte";
  import People from "../../ui/People.svelte";
  import PlayBar from "../../ui/PlayBar.svelte";
  import Room from "../../ui/Room.svelte";
  import { scenes } from "../../ui/scenes";
  import Stamp from "../../ui/Stamp.svelte";
  import StoryLog from "../../ui/StoryLog.svelte";
  import StoryNote from "../../ui/StoryNote.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import { SCRIBE } from "../ai/jobs";
  import type { MapOthers } from "../map/page.svelte";
  import { Models, sameModel } from "../ai/mine.svelte";
  import { Aloud } from "../aloud/aloud.svelte";
  import AloudNote from "../aloud/AloudNote.svelte";
  import VoicesPage from "../aloud/VoicesPage.svelte";
  import { NAME } from "../assistant/name";
  import { asks } from "../close/asks.svelte";
  import { OwnClose } from "../close/close.svelte";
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
  import { groupThatHeard, inSteps, isCovered, isPersona } from "./groups";
  import Beside from "./Beside.svelte";
  import HereSheet from "./HereSheet.svelte";
  import { journey } from "./journey.svelte";
  import LeaveBehind from "./LeaveBehind.svelte";
  import LineSheet from "./LineSheet.svelte";
  import MemoryScreen from "../memory/MemoryScreen.svelte";
  import { YOU } from "./ledger.svelte";
  import { markText } from "./marks";
  import { moodSuggestions } from "./moods";
  import { modelFor } from "./models";
  import { meanwhileOf } from "./personas";
  import PictureOfMessage from "./PictureOfMessage.svelte";
  import Between from "./Between.svelte";
  import Personas from "./Personas.svelte";
  import { Pictures } from "./pictures.svelte";
  import { inOneLine, type Passing, placeInWords } from "./places.svelte";
  import WaysToBegin from "./WaysToBegin.svelte";
  import { Playing, readerOf } from "./playing.svelte";
  import { pace } from "./reading.svelte";
  import { isDeleted, isPerson, speakerId } from "./story.svelte";
  import Nudges from "./Nudges.svelte";
  import { labelOf } from "./nudges";
  import NextRequest from "./NextRequest.svelte";
  import { headings, saidElsewhere } from "./stamps";
  import StorySettings, { type Part } from "./StorySettings.svelte";
  import { isOn } from "./talk-starts";
  import Suggest from "../suggest/Suggest.svelte";
  import WriteTabs from "../../ui/WriteTabs.svelte";
  import { OwnLevels } from "../levels/levels.svelte";
  import { Taste } from "../taste/taste.svelte";
  import { Tired } from "../tired/tired.svelte";
  import { isNew, openWith, seen, WORTH } from "../worth/seen.svelte";
  import { whyEnded } from "./turns";
  import { inWords } from "./waits";
  import { askedNarrator, askedOther } from "./asked.svelte";
  import { saysAges, withoutAge } from "../characters/level";
  import NewestReply from "./NewestReply.svelte";
  import MissingAges from "../characters/MissingAges.svelte";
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
  const levels = untrack(() => new OwnLevels(data));
  const close = untrack(() => new OwnClose(data));
  const tired = untrack(() => new Tired(data));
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
        ...(!others && { taste, levels, close }),
        tired,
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
  /** A theme of "Ask me first" that would fit now. */
  const theme = $derived(others ? undefined : asks.of(story.id));
  $effect(() => {
    if (others || story.state !== "open" || playing.writing || !close.ready) return;
    void [story.branch, story.saved, close.menus];
    untrack(() => asks.look(story.id, playing.momentHere));
  });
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
    levels.close();
    close.close();
    tired.close();
    models.close();
    playing.close();
    pictures.close();
  });

  /** Who is here stands beside the story, and not only in a sheet. */
  const wide = new MediaQuery("min-width: 1000px");
  let log = $state<StoryLog<Step>>();
  let answers = $state<Answers>();
  /** What the button for a suggested message says and does. */
  let suggest = $state.raw<{ label: string; onclick: () => void }>();
  /** The message that was tapped. */
  let touched = $state<string>();
  /** The version of it that is on screen. It can go away while its sheet is open. */
  const line = $derived.by(() => {
    const tapped = touched === undefined ? undefined : story.find(touched);
    const ids = tapped && story.versions(tapped).map(({ id }) => id);
    return ids && all.find(({ id }) => ids.includes(id));
  });
  /** Whose model is being chosen. */
  let choosing = $state.raw<Audience>();
  let settings = $state(false);
  /** The part of them that is open at once, for whoever comes from a note about it. */
  let settingsAt = $state<Part>();
  function openSettings(at?: Part) {
    settingsAt = at;
    settings = true;
  }
  let keeping = $state(false);
  let between = $state(false);
  let casting = $state(false);
  let looking = $state(false);
  let remembering = $state(false);
  let searching = $state(false);
  /** What `StoryLog` goes to, once for each time it is set. */
  let spot = $state.raw<{ key: string }>();
  let nudging = $state(false);
  let deleting = $state.raw<SavedMessage>();
  let hereOpen = $state(false);
  /** The talk about the story, which stands beside it. */
  let talking = $state(false);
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
      talking ||
      hereOpen ||
      leaving !== undefined ||
      line !== undefined ||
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
  let toldForgets = $state(false);
  /** Why the oldest messages are lost to the AI. What the Scribe reads is not, so nobody
   * needs to hear of it. */
  const forgets = $derived.by(() => {
    if (!playing.overflows || toldForgets || !story.saved) return undefined;
    if (!story.saved.memory.on) return "off";
    return memory.oldPart() && "from_file";
  });
  async function scribeOn() {
    const isOn = await story.trySave([], (now) => ({ ...now, memory: { ...now.memory, on: true } }));
    if (isOn) await memory.read();
  }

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
  /** Whose age a story for adults still needs. It says so once. */
  const ageless = $derived.by(() => {
    const people = [...new Set(story.pieces.values())];
    if (!saved || others || askedOther.has(saved) || !saysAges(saved.level, people)) return [];
    return withoutAge(people);
  });
  const leaveAges = () => void (saved && askedOther.add(saved));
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

  /** On a line. Its model stands in "Here", and in what a tap on it opens. */
  const who = (line: SavedMessage) => {
    const its = writer(line);
    return its && { ...its, model: undefined };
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
  /** The last message of the story itself. */
  const newest = $derived(story.branch.findLast(({ out_of_character }) => !out_of_character));
  const happened = $derived(
    newest && saved && !isCovered(saved)(newest) ? whatHappened(story, newest) : undefined,
  );
  const called_for = $derived(
    offStage.length > 0
      ? calledFor(story)
          .filter(({ id }) => !places.isKeptOut(id))
          .map((one) => ({ ...one, name: shown({ character: one.id }).name }))
      : [],
  );
  $effect(() => {
    const ids = hereOpen || wide.current ? (story.roleplay?.cast ?? []).map(({ piece }) => piece) : story.stage;
    pictures.want([saved?.picture, story.persona?.picture, ...ids.map((one) => story.pieces.get(one)?.picture)]);
  });

  /** A story without a picture has a painted room, so that it never begins as a black field. */
  const scene = $derived(saved && (saved.picture ? pictures.src(saved.picture) : scenes[0]!.src));
  /** Picked in the settings and not saved yet. */
  let colours = $state.raw<StoryColours | null>();
  // The page takes the colours of the story's picture, and gives them back after it. So does
  // the map over the story, and then they are taken anew.
  $effect(() => {
    if (!under) void showPicture(scene, colours === undefined ? saved?.colours : colours);
  });
  onDestroy(() => void showPicture(undefined));

  // The reply being written stands at the end until it is saved under its id.
  const all = $derived.by(() => {
    const now = playing.writing ?? playing.unkept?.writing;
    // Another version takes the place of the reply and of what came after it.
    const from = now ? story.branch.findIndex((message) => message.after === now.after) : -1;
    const isThere = story.branch[from]?.id === now?.id;
    const stays = from < 0 || isThere ? story.branch : story.branch.slice(0, from);
    const kept = stays.filter((message) => !isDeleted(message));
    if (!now || now.coming || isThere) return kept;
    const { id, aside, model, present } = now;
    const line = { id, from: now.from, name: "", text: "", out_of_character: now.from === "outside" ? (aside ?? { reader: story.usualReader, standing: false }) : aside, model: model.ref, present };
    return [...kept, line as SavedMessage];
  });
  /** The story, and what is said about it. The two never stand in one place. */
  const lines = $derived(all.filter(({ out_of_character }) => !out_of_character));
  const saidBeside = $derived(all.filter(({ out_of_character }) => out_of_character));
  /** What happened without whom the user plays is covered, and in a row it is one. */
  const isElsewhere = $derived(saved && !uncovered.always ? isCovered(saved) : () => false);
  type Step = ReturnType<typeof inSteps>[number];
  const steps = (all: readonly SavedMessage[]): Step[] => inSteps(all, isElsewhere);
  const headed = $derived(
    saved ? headings(saved, story.branch, steps(lines)) : new Map<string, string>(),
  );
  /** The steps that the user has uncovered, by their first message. */
  let uncoveredSteps = $state.raw<ReadonlySet<string>>(new Set());
  function uncover(id: string, open: boolean) {
    const others = [...uncoveredSteps].filter((one) => one !== id);
    uncoveredSteps = new Set(open ? [...others, id] : others);
  }
  const openedLines = $derived(
    new Set(
      [...steps(lines), ...steps(saidBeside)]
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

  // An id and not the reply itself, which changes with every word that arrives.
  const writtenIn = $derived.by(() => {
    const now = playing.writing ?? playing.unkept?.writing;
    return now && saved ? groupThatHeard(saved, now) : null;
  });
  /** Where a reply is being written, if the top of the page names another place. */
  const writtenAt = $derived(
    writtenIn !== null && saved?.stamps === "shown"
      ? saidElsewhere(story.stampIn(writtenIn), story.stamp)
      : undefined,
  );
  const isWritten = (id: string) => id === (playing.writing ?? playing.unkept?.writing)?.id;

  const lit = $derived.by(() => {
    const last = steps(lines.slice(-1))[0];
    const from = last?.covered ? undefined : last?.lines[0].from;
    return from && !isPerson(from) ? speakerId(from) : undefined;
  });

  /** What the Ledger says of somebody at a glance. What only they know stays in it. */
  const noted = $derived.by(() => {
    const pages = ledger.on ? ledger.pages(face) : [];
    return new Map(
      pages.map(({ who, lines }) => {
        const open = lines.filter(({ secret }) => !secret);
        const doing = open.find(({ name }) => name === lineNames.doing);
        const worn = open.flatMap((line) => ("pieces" in line ? line.pieces.filter(({ secret }) => !secret) : []));
        return [who.id, { doing: doing && "text" in doing ? doing.text : undefined, wears: wears(worn) }];
      }),
    );
  });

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
      at: stretch.ids.length + 1,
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

  function readerKey(reader: MessageReader): string {
    if (reader === "everyone") return reader;
    return typeof reader.only === "string" ? reader.only : reader.only.character;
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

  /** Goes to a message of the branch. */
  function show({ id }: Pick<SavedMessage, "id">) {
    if (saidBeside.some((line) => line.id === id)) return void (talking = true);
    const its = steps(lines).find((one) => one.lines.some((line) => line.id === id));
    spot = { key: its?.id ?? id };
  }

  async function sendOut(id: string) {
    const back = await playing.sendOut(id);
    // The page says itself why something could not be saved.
    if (back) toast(`${nameIn(id)} is out of the scene`, () => void back());
  }
  /** One sheet takes the place of the other. */
  function fromHere(open: () => void) {
    hereOpen = false;
    open();
  }
  function send() {
    log?.newest();
    // Whoever types it out like this gets the answer beside the story.
    if (typedOutOfCharacter(playing.draft) !== undefined) talking = true;
    void playing.send(undefined);
  }
  /** Words for the AI, typed where one plays. They go there as they are. */
  const isMeantForAi = $derived(/^\s*(((dear|hey|hi|ok|okay)[ ,]+)?(narrator|ai|ooc)\b|\(\()/i.test(playing.draft));
  function sayBeside() {
    const words = typedOutOfCharacter(playing.draft) ?? playing.draft.trim();
    playing.beside = [playing.beside.trim(), words].filter(Boolean).join("\n");
    playing.draft = "";
    talking = true;
  }
  function backToStory(who?: Audience | null) {
    log?.newest();
    void playing.goOnWithStory(playing.readsNext, who);
  }
  const isTalkOpen = $derived(playing.talkedOver.length > 0);
  /** What an AI outside the story is asked, or what went wrong with it. */
  const isAnswering = $derived(
    [playing.writing?.from, playing.coming?.from, playing.soon, playing.failure?.task?.speaker].includes("outside") ||
      (playing.unanswered && playing.talkedOver.length > 0),
  );
  /** The last thing said beside the story that was on the screen. */
  let seenBeside = $state<string>();
  const lastBeside = $derived(playing.talkedOver.findLast((line) => !isPerson(line.from) || line.from.persona !== saved?.playing)?.id);
  $effect(() => {
    // What was there when the story was opened is not new.
    if (talking || (seenBeside === undefined && story.state === "open")) seenBeside = lastBeside ?? "";
  });
  const isUnseen = $derived(lastBeside !== undefined && seenBeside !== undefined && lastBeside !== seenBeside);
  /** The line of the story that something was said after, in a few words. */
  function cameAfter(first: SavedMessage) {
    const at = all.findIndex(({ id }) => id === first.id);
    const its = all.slice(0, at).findLast(({ out_of_character, hidden }) => !out_of_character && !hidden);
    if (!its || isHidden(its) || isArriving(its)) return undefined;
    const words = its.text.replace(/\*/g, "").replace(/\s+/g, " ").trim();
    const short = words.length > 48 ? `${words.slice(0, 47).trimEnd()}…` : words;
    return { id: its.id, words: `${writer(its)?.name ?? "you"}: ${short}` };
  }
  /** Puts it in the message box. The scene moves once that is sent. */
  function goTo(place: string) {
    playing.draft = places.goTo(place, playing.draft);
  }
  $effect(() => {
    if (!under) return;
    untrack(() => aloud.stop());
    talking = hereOpen = settings = keeping = between = casting = aloud.open = false;
    looking = remembering = nudging = false;
    leaving = choosing = deleting = pictured = touched = undefined;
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
    if (one.what === "left" && one.stays) return `${nameIn(one.who)} stays behind.`;
    if (one.what === "left") {
      return `${nameIn(one.who)} leaves${one.to ? ` for ${placeInWords(one.to)}` : ""}.`;
    }
    if (one.what === "way") return `Do you go to ${placeInWords(one.place)}?`;
    const names = places.company.map(nameIn);
    const others = names.length ? `, with ${inOneLine(names)}` : "";
    return `You are at ${placeInWords(one.place)} now${others}.`;
  };
  function goOnWithout() {
    others?.goOnWithout(story.goOnWithout());
    if (["unsure", "arriving"].includes(playing.failure?.problem ?? "")) playing.retry();
  }

  function talk() {
    log?.newest();
    playing.talk();
  }
  function call(id: string) {
    log?.newest();
    playing.call(voiceOf(id));
  }
  function rewrite(line: SavedMessage, length?: "shorter" | "longer", wish?: string) {
    log?.newest();
    void playing.rewrite(line, length, wish);
  }
  /** Nobody writes or is about to. Also while a talk is held between two replies. */
  const isStill = $derived(!playing.stretch || (playing.paused && !playing.writing && !playing.coming));
  /** What "Again" writes once more: the newest reply. */
  const again = $derived(
    newest && isStill && !newest.hidden && !isPerson(newest.from) && !isHidden(newest) && !isArriving(newest)
      ? newest
      : undefined,
  );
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
  <IconButton icon="lamp" label="Ask {NAME}" onclick={() => (opener.open = true)} />
  <IconButton
    icon="settings"
    label="Turns and settings"
    aria-haspopup="dialog"
    onclick={() => openSettings()}
  />
{/snippet}

{#snippet company()}
  <Company people={cast} {lit} {called} oncall={call} onmore={() => (hereOpen = true)} />
{/snippet}

{#snippet people()}
  <People
    people={cast.map((who) => ({ who, ...noted.get(who.id), stays: saved && isPersona(saved, who.id) }))}
    you={story.persona && { who: { ...face(story.persona.id), id: story.persona.id }, ...noted.get(YOU) }}
    onyou={several ? undefined : () => fromHere(() => (casting = true))}
    {lit}
    {called}
    order={byTurns}
    untitled={!wide.current}
    oncall={(id) => {
      hereOpen = false;
      call(id);
    }}
    onout={(id) => void sendOut(id)}
    away={offStage}
    onbring={(id) => void story.bring(id)}
    onmodel={(id) => (choosing = voiceOf(id))}
  >
    {#if ledger.on}
      <Button small icon="book" aria-haspopup="dialog" onclick={() => fromHere(() => openLedger())}>Ledger</Button>
    {/if}
    <Button small icon="memory" aria-haspopup="dialog" onclick={() => fromHere(() => (remembering = true))}>What is remembered</Button>
    <Button small icon="sound" aria-haspopup="dialog" onclick={() => fromHere(() => (aloud.open = true))}>Voices</Button>
    <Button small icon="branch" aria-haspopup="dialog" onclick={() => fromHere(() => (between = true))}>Who they are to each other</Button>
    {#if screens.write}<Button small icon="add" href={address.write(story.id)}>Somebody new</Button>{/if}
  </People>
{/snippet}

{#snippet reply()}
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
{/snippet}

{#snippet after()}
  {#if isTalkOpen && !talking && !playing.stretch}
    <StoryNote
      text="You were talking about the story."
      action={{ label: "Go on with the story", onclick: () => backToStory() }}
      also={{ label: "Talk on", onclick: () => (talking = true) }}
    />
  {/if}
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
    {:else if one.what === "way"}
      <StoryNote text={passed(one)} action={{ label: "Go there", onclick: () => void places.goThere(one) }} />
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
        action={places.canUndo(one) ? { label: one.what === "left" && one.stays ? "They come along" : "Not yet", onclick: () => void places.notYet(one) } : undefined}
      />
    {/if}
  {/each}
  {#if happened && isTold}<StoryNote text={happened} action={{ label: "Events", onclick: () => openSettings("events") }} />{/if}
  {#each isTold ? called_for : [] as { id, name, isNamed } (id)}
    <StoryNote
      text={isNamed ? `${name} was called.` : `Bring in ${name}?`}
      action={{ label: isNamed ? `Bring in ${name}` : `Yes, bring in ${name}`, onclick: () => story.bring(id) }}
    />
  {/each}
  {#if ledger.news.length > 0 && isTold}
    <LedgerNews
      news={ledger.news.map(({ text }) => text)}
      onopen={() => openLedger(ledger.news[0]?.whose)}
    />
  {/if}
  {#if !isAnswering}{@render reply()}{/if}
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
      also={{ label: "Pick another", onclick: () => openSettings("turns") }}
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
      action={{ label: "Pick another", onclick: () => openSettings("turns") }}
    />
  {/if}
  {#if forgets === "off"}
    <StoryNote
      text="This story has grown long, and the {SCRIBE} is switched off in it. So the AI forgets the oldest messages."
      action={{ label: "Switch on", onclick: () => void scribeOn() }}
      also={{ label: "All right", onclick: () => (toldForgets = true) }}
    />
  {:else if forgets === "from_file"}
    <StoryNote
      text="This story has grown long, and the {SCRIBE} has not read the part that came from a file. So the AI forgets its oldest messages."
      action={{ label: "Have it read", onclick: () => (remembering = true) }}
      also={{ label: "All right", onclick: () => (toldForgets = true) }}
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
  {#if ageless.length > 0}
    <Notice title="This story is for adults, and an age is missing">
      <MissingAges
        people={ageless}
        onage={(id, age) => story.changePiece(id, (now) => ({ ...now, age }))}
        onleave={leaveAges}
      />
      <div class="answers">
        <Button small look="plain" onclick={leaveAges}>Leave it like this</Button>
      </div>
    </Notice>
  {/if}
  <SyncNotice {data} {problem} />
  {#if close.problem && !others}
    <Notice look="warning" title="Your NSFW and Edge menus don’t open">
      Nothing in them counts right now, and your own word doesn’t end a scene. “Stop” still does.
      <a href={address.nsfw}>Look at it</a>
    </Notice>
  {/if}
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
  <Message
    who={who(line)}
    name={several ? line.name || undefined : undefined}
    text={textOf(line)}
    aside={line.out_of_character ? { readers: line.hidden ? "no AI reads it" : reads(line.out_of_character.reader) } : undefined}
    mark={markText(line.mark)}
    hidden={line.hidden}
    picture={pictureOf(line)}
    writing={isArriving(line)}
    onall={showAll(line)}
    onpick={() => isArriving(line) || (touched = line.id)}
    oncopy={copy}
  />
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

{#snippet tabs()}
  <WriteTabs
    beside={false}
    playing={story.persona?.name}
    dot={isUnseen ? "Something new was said" : undefined}
    suggests={models.choices.length > 0}
    onchange={() => (talking = true)}
  />
{/snippet}

{#snippet write()}
  {#if asked}
    <AsksYou
      from={asked.from}
      to={{ ...shown({ persona: asked.id }) }}
      onanswer={() => void playing.play(asked.id)}
    />
  {/if}
  {#if isMeantForAi}
    <StoryNote text="Meant for the AI, not for the room?" action={{ label: "Say it beside the story", onclick: sayBeside }} />
  {/if}
  {#if places.going}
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
  <Suggest {playing} {models} bind:offer={suggest} onback={() => answers?.back()} />
  <Answers
    bind:this={answers}
    bind:text={playing.draft}
    {tabs}
    next={playing.chosen && playing.soon !== playing.chosen ? shown(playing.chosen).name : undefined}
    onanyone={() => playing.chosen && playing.call(playing.chosen)}
    onsend={send}
    onstop={playing.stretch ? () => playing.stop() : undefined}
    talk={counted}
    mine={{ next: playing.mine, onclick: () => (playing.mine = true) }}
    narrator={hasNarrator && saved?.narrator.style !== "voices_everyone"
      ? { name: "the narrator", next: called === "narrator", onclick: () => call("narrator") }
      : undefined}
    {suggest}
    playing={several && story.persona
      ? { ...shown({ persona: story.persona.id }), onclick: () => (casting = true) }
      : undefined}
  />
{/snippet}

{#snippet bar()}
  <PlayBar
    onhere={() => (hereOpen = true)}
    onagain={again && (() => rewrite(again))}
    play={counted
      ? { state: counted.paused ? "held" : "going", onclick: () => playing.hold() }
      : { state: "ready", onclick: playing.stretch ? undefined : talk }}
    busy={playing.writing !== undefined || playing.coming !== undefined}
    onnudge={() => (nudging = true)}
    last={screens.map
      ? { icon: "map", word: "Map", href: address.map(story.id) }
      : { icon: "memory", word: "Memory", onclick: () => (remembering = true) }}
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
    {#if story.state === "open" && saved}
      <Room
        title={saved.name}
        {back}
        dot={isNew(noticed, unsure) || (theme && theme.at > seen.at) ? WORTH : undefined}
        src={scene}
        company={wide.current ? undefined : company}
        stamp={saved.stamps === "shown" && story.stamp ? place : undefined}
        {menu}
        people={wide.current && !talking ? people : undefined}
        {write}
        {bar}
        stays={playing.stretch !== undefined || playing.draft.trim() !== "" || places.going !== undefined || asked !== undefined}
        onplay={talk}
      >
        <StoryLog bind:this={log} items={steps(lines)} key={({ id }) => id} at={spot}>
          {#snippet top()}
            {#if !story.whole}
              <div class="note"><StoryNote text="Something before this has not arrived or cannot be read." /></div>
            {/if}
          {/snippet}
          {#snippet row({ id, lines: inside, covered })}
            {#if covered}
              {@render elsewhere(id, inside)}
            {:else}
              {const said = $derived(headed.get(id) ?? (isWritten(id) ? writtenAt : undefined))}
              {#if said}<div class="note"><StoryNote text={said} /></div>{/if}
              {@render message(inside[0])}
            {/if}
          {/snippet}
          {#snippet end()}
            <!-- Not for the first words of a scene, which no AI wrote. -->
            {#if again?.model && lines.at(-1)?.id === again.id}
              <div class="note"><NewestReply {playing} line={again} onopen={() => (touched = again.id)} /></div>
            {/if}
            <div class="note" role="status">
              {#if lines.length === 0}
                {#if saved.newest === null}<WaysToBegin {story} />{/if}
                <StoryNote text="Nothing has been said yet. Write the first line, or let them begin." />
              {/if}
              {@render after()}
            </div>
          {/snippet}
        </StoryLog>
      </Room>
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
  {#if line && story.state === "open"}
    <LineSheet
      {playing}
      {aloud}
      {tired}
      {line}
      who={writer(line)}
      oncopy={copy}
      onclose={() => (touched = undefined)}
      onmodel={(id) => (choosing = voiceOf(id))}
      onrewrite={rewrite}
      onflip={(to) => void playing.flip(line, to)}
      onedit={edit}
      onpicture={({ id }) => (pictured = id)}
      ondelete={(line) => (deleting = line)}
    />
  {/if}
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
      {#if noticed || unsure.length > 0 || theme}
        <div><Button icon="star" href={address.worth(story.id)}>Worth a look</Button></div>
      {/if}
      <!-- Where one goes from here, before all that is set. -->
      <div class="look">
        {#if screens.map}<Button icon="map" href={address.map(story.id)}>Map</Button>{/if}
        <Button
          icon="search"
          onclick={() => {
            settings = false;
            searching = true;
          }}>Search this story</Button
        >
        <!-- Only once there is such a page. -->
        {#if screens.write}
          <Button icon="edit" href={address.write(story.id)}>Change the story and its people</Button>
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
      <StorySettings
        {playing}
        {saved}
        {cast}
        at={settingsAt}
        shared={others !== undefined}
        models={[...models.choices, ...models.deciders, ...models.painters]}
        deciders={models.deciders}
        writers={models.choices}
        bind:picked={colours}
        onleave={() => (settings = false)}
      />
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
  <Between {data} {story} {pictures} here={[...new Set([...story.stage, ...(saved ? [saved.playing] : [])])]} bind:open={between} />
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
  <Nudges {playing} bind:open={nudging} onpick={() => log?.follow()} />
  <Beside
    {playing}
    bind:open={talking}
    side={wide.current}
    steps={steps(saidBeside)}
    {cameAfter}
    onshow={(id) => show({ id })}
    people={cast.filter(({ id, player }) => !isQuiet(id) && player === undefined)}
    narrator={hasNarrator}
    {readerKey}
    {readerOf}
    nameOf={(id) => (id === "narrator" ? "The narrator" : story.nameOf({ character: id }))}
    shared={others !== undefined}
    ongo={backToStory}
  >
    {#snippet line({ id, lines: inside, covered })}
      {#if covered}{@render elsewhere(id, inside)}{:else}{@render message(inside[0])}{/if}
    {/snippet}
    {#snippet state()}{#if isAnswering}{@render reply()}{/if}{/snippet}
  </Beside>
  <HereSheet
    {playing}
    bind:open={hereOpen}
    face={(piece) => shown(piece === saved?.playing ? { persona: piece } : { character: piece })}
    ongo={goTo}
    people={wide.current ? undefined : people}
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
        <div class="missed">
          <p>
            Something from the last messages is missing here. The {SCRIBE} tries again by itself.
          </p>
          <Button small onclick={() => ledger.lookOver()}>Have the {SCRIBE} look it over</Button>
        </div>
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
          show({ id: message });
        }}
      />
    {/if}
  </Dialog>
{/if}

<style>
  .answers {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
  }
  .missed {
    margin-bottom: 16px;
  }
  .missed p {
    margin: 0 0 8px;
    color: var(--mut);
  }
  .note:not(:has(*)) {
    display: none;
  }
  /* Between cards it stands on the picture. */
  :global(:root[data-lines="cards"]) .note {
    justify-self: start;
    max-width: 100%;
    padding: 7px 12px;
    border-radius: var(--r-big);
    background: var(--panel);
  }
  .look {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .quiet {
    display: grid;
    gap: 16px;
    max-width: 60ch;
    padding: 24px;
  }
</style>
