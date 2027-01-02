<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { checkPublish, EngineError } from "../../engine";
  import { mapSecrets, offerMaps } from "../../engine/map";
  import type { MapPick } from "../../engine/types/MapPick";
  import type { LibraryItem } from "../../protocol/LibraryItem";
  import type { LibraryLevel } from "../../protocol/LibraryLevel";
  import AgesField from "../../ui/AgesField.svelte";
  import Button from "../../ui/Button.svelte";
  import CharacterCard from "../../ui/CharacterCard.svelte";
  import Empty from "../../ui/Empty.svelte";
  import Icon from "../../ui/Icon.svelte";
  import LevelBadge from "../../ui/LevelBadge.svelte";
  import { grown, levelNames, levels } from "../../ui/library";
  import LongList from "../../ui/LongList.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Row from "../../ui/Row.svelte";
  import SceneCard from "../../ui/SceneCard.svelte";
  import inn from "../../ui/scenes/inn.webp";
  import SearchField from "../../ui/SearchField.svelte";
  import Segments from "../../ui/Segments.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextArea from "../../ui/TextArea.svelte";
  import TextField from "../../ui/TextField.svelte";
  import WordsField from "../../ui/WordsField.svelte";
  import Drafted from "../characters/Drafted.svelte";
  import Shown from "../characters/Shown.svelte";
  import { address } from "../shell/address";
  import { askBeforeLeaving } from "../shell/unsent.svelte";
  import WayBack from "../../ui/WayBack.svelte";
  import Back from "./Back.svelte";
  import { pictureOf as cardOf } from "./card";
  import { common } from "./catalogue";
  import Differences from "./Differences.svelte";
  import { Own as Owned } from "./holdings.svelte";
  import Labels from "./Labels.svelte";
  import type { Library } from "./library.svelte";
  import { differences, mapsOf, partsOf, peopleOf } from "./lines";
  import { type Link, saveLink, type Source } from "./notes";
  import { OwnMaps, pickAgain, scenePick, stillThere, usualPick, withoutNames } from "./own-map.svelte";
  import PenNames from "./PenNames.svelte";
  import { barePlace, painted, paintings } from "./painted";
  import PickMap from "./PickMap.svelte";
  import { findPrivate, type Found, keyOf, type Mine, readMine } from "./private";
  import PublicMap from "./PublicMap.svelte";
  import {
    asPublish,
    booksOf,
    type Draft,
    draft,
    find,
    frontOf,
    makersOf,
    makersOfMaps,
    othersIn,
    type Own,
    type OwnMap,
    PictureProblem,
    type Ready,
    redrawAll,
    Sender,
    sourceOf,
    tidy,
    beginsWith,
    keepsNote,
    unreadIn,
  } from "./publish";
  import { readable } from "../characters/filled-in";
  import { thingsWaiting } from "../chat/waiting";
  import TieTicks from "../characters/TieTicks.svelte";
  import StoryView from "./StoryView.svelte";
  import { isAbove, whyNotPublished } from "./words";

  type Props = {
    library: Library;
    email: string;
    /** The item to update. Without it, a new one is published. */
    update?: string | undefined;
    /** The map to begin with. */
    map?: { story: string; map: string } | undefined;
  };
  let { library, email, update, map: given }: Props = $props();

  // One page for one item and one store.
  // svelte-ignore state_referenced_locally
  const owned = new Owned(library.data);
  // svelte-ignore state_referenced_locally
  const sender = new Sender(library.api);
  onDestroy(() => {
    unsubscribe();
    owned.close();
    ownMaps?.close();
    letGo();
    void sender.discard();
  });

  let failed = $state("");
  let before = $state.raw<LibraryItem>();
  let link = $state.raw<Link>();
  let opened = $state(false);

  async function open() {
    failed = "";
    try {
      await Promise.all([owned.open(), library.refreshMine()]);
      if (update) {
        before = await library.api.item(update);
        link = library.notes.links.find(({ item }) => item === update);
        if (link?.source.kind === "map") await openMaps(link.source.story, link.source.id);
        else {
          const its = link && find(link.source, owned.all);
          if (its) choose(its);
          if (its?.kind === "scene" && link?.pick) await putMap(true);
        }
      } else if (given) {
        part = "map";
        await openMaps(given.story, given.map);
      }
      opened = true;
    } catch (error) {
      failed = library.say(error);
    }
  }
  onMount(open);

  const mine = $derived(library.mine);
  const correction = $derived(mine?.corrections.find(({ id }) => id === update));

  // What to publish

  let source = $state.raw<Source>();
  /** As it is now, also after it was changed elsewhere. */
  const own = $derived.by((): Own | undefined => {
    if (source?.kind === "map") return ownMap && { kind: "map", content: ownMap };
    const its = source && find(source, owned.all);
    return its?.kind === "scene" && withMap ? { ...its, map: ownMaps?.story === its.content.id ? ownMap : undefined } : its;
  });
  /** What of a map goes along, by itself or with its scene. */
  const goes = $derived(own?.kind === "map" ? own.content : own?.kind === "scene" ? own.map : undefined);

  /** The person wants the scene to bring its map along. */
  let withMap = $state(false);
  /** Why it cannot. */
  let noMap = $state("");
  // A map comes with its whole story or scene, which is opened first.
  let ownMaps = $state.raw<OwnMaps>();
  let pick = $state.raw<MapPick>();
  const offer = $derived.by(() => {
    const whole = ownMaps?.whole;
    return whole && pick && offerMaps(whole, pick.map);
  });
  const ownMap = $derived.by((): OwnMap | undefined => {
    const whole = ownMaps?.whole;
    if (!ownMaps || !whole || !pick || !offer) return undefined;
    const { map } = pick;
    const name = ownMaps.maps.find(({ id }) => id === map)?.name ?? "";
    return { id: map, name, summary: "", whole, pick: stillThere(pick, offer), look };
  });
  let look = $state("");
  let openingMap = $state(false);
  /** Of several that are opened, only the last one counts. */
  let opening = 0;
  async function openMaps(story: string, map?: string, isScene = false) {
    problem = "";
    openingMap = true;
    const mine = ++opening;
    ownMaps?.close();
    const next = new OwnMaps(library.data, story, isScene);
    try {
      await next.open();
      if (mine !== opening) return next.close();
      const { whole, first, why } = next;
      const has = (map: string) => next.maps.some(({ id }) => id === map);
      let which = map ?? (has(first) ? first : next.maps[0]?.id);
      if (isScene) {
        // Of a scene the whole map goes along, not one inside another.
        which = which && has(which) ? which : next.maps[0]?.id;
        which &&= next.around(which);
      }
      if (!gone && why) {
        next.close();
        problem = why;
        return;
      }
      if (gone || !whole || !which || !has(which)) {
        next.close();
        problem = `There is nothing on the map of that ${isScene ? "scene" : "story"} yet, or it cannot be opened.`;
        return;
      }
      ownMaps = next;
      pickMap(which, isScene);
    } finally {
      if (mine === opening) openingMap = false;
    }
  }
  /** Puts the map of the scene that is chosen into what goes along, or takes it out. */
  async function putMap(on: boolean) {
    if (source?.kind !== "scene") return;
    withMap = on;
    noMap = "";
    const { id } = source;
    if (!on || ownMaps?.story === id) return;
    pick = undefined;
    await openMaps(id, link?.source.id === id ? link.pick?.map : undefined, true);
    if (ownMaps?.story === id || source?.id !== id || openingMap) return;
    withMap = false;
    noMap = problem;
  }
  function pickMap(map: string, isScene = false) {
    if (!ownMaps?.whole) return;
    look = ownMaps.lookOf(map);
    const offered = offerMaps(ownMaps.whole, map);
    const last = link?.source.id === (isScene ? ownMaps.story : map) && link.pick?.map === map ? link.pick : undefined;
    const usual = isScene ? scenePick(offered, map, ownMaps.secret) : usualPick(offered, map, false, undefined, ownMaps.secret);
    pick = last ? pickAgain(last, offered, before?.story) : usual;
    if (!isScene && ownMap) choose({ kind: "map", content: ownMap });
  }
  let part = $state<Own["kind"]>("character");
  let query = $state("");
  const places = [
    { value: "character", label: "Characters" },
    { value: "story", label: "Stories" },
    { value: "scene", label: "Scenes" },
    { value: "lorebook", label: "Lorebooks" },
    { value: "map", label: "Maps" },
  ] as const;
  /** An item stays what it is. A story becomes a scene. */
  const offered = $derived(
    places.filter(({ value }) => !before || (value === "story" ? "scene" : value) === before.entry.kind),
  );
  const from = $derived(offered.some(({ value }) => value === part) ? part : offered[0]!.value);
  const nameOf = (one: Own) => (one.kind === "lorebook" ? one.content.book : one.content).name;
  const aboutOf = (one: Own) => (one.kind === "lorebook" ? one.content.book : one.content).summary;
  const choices = $derived.by((): Own[] => {
    const { characters, scenes, stories, books } = owned.all;
    const all: Own[] =
      from === "character"
        ? characters.map((content) => ({ kind: from, content }))
        : from === "scene"
          ? scenes.map((content) => ({ kind: from, content }))
          : from === "story" || from === "map"
            ? stories
                .filter(({ content }) => from !== "map" || content.map.on)
                .map((story) => ({ kind: "story" as const, ...story }))
            : books.map((content) => ({ kind: from, content }));
    const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return all.filter((one) => {
      const text = `${nameOf(one)}\n${aboutOf(one)}`.toLocaleLowerCase();
      return words.every((word) => text.includes(word));
    });
  });

  // How it stands in the library

  let creator = $state("");
  /** Nothing is chosen for the creator. */
  let level = $state<LibraryLevel>();
  let themes = $state<string[]>([]);
  let adults = $state(false);
  let name = $state("");
  let summary = $state("");
  let tags = $state<string[]>([]);
  let books = $state<string[]>([]);
  /** Ties that go along though whom they lead to does not, and those that could. */
  let ties = $state<string[]>([]);
  let others = $state.raw<Draft["tiesLeftOut"]>([]);
  let note = $state("");
  let ages = $state<Record<number, number>>({});
  /** Names that give way to whoever plays, and finds that may stay. */
  let without = $state<string[]>([]);
  let left = $state<string[]>([]);
  /** The words that the item has without a change here. */
  let plain = { name: "", summary: "", tags: [] as string[] };
  let tagsLeftOut = $state<string[]>([]);

  function choose(next: Own) {
    problem = "";
    if (next.kind !== "map") withMap = false;
    noMap = "";
    let first: Draft;
    try {
      first = draft(next, owned.all, [], {});
    } catch (error) {
      if (!(error instanceof EngineError)) throw error;
      problem = whyNotPublished(error.problem);
      return;
    }
    const front = frontOf(first.story);
    plain = { name: front.name, summary: front.summary, tags: front.tags };
    tagsLeftOut = first.tagsLeftOut;
    const words = link?.words ?? {};
    name = words.name ?? plain.name;
    summary = words.summary ?? plain.summary;
    tags = [...(words.tags ?? plain.tags)];
    ages = { ...words.ages };
    without = [...(words.without ?? [])];
    left = [];
    withCard = true;
    noPicture = barePlace(first.story) !== undefined;
    painting = painted.find(({ id }) => link?.pictures[id])?.id ?? "";
    looking = false;
    made = undefined;
    sure = false;
    const offered = booksOf(next, owned.all).map(({ book }) => book.id);
    ties = [];
    others = first.tiesLeftOut;
    books = (link?.books ?? []).filter((id) => offered.includes(id));
    creator = before?.entry.creator.id ?? (mine?.creators.length === 1 ? mine.creators[0]!.id : "");
    if (before) {
      const { entry } = before;
      level = entry.level;
      const theirs = entry.themes.filter((theme) => !correction?.themes.includes(theme));
      // The rule for Edge counts the creator's own.
      themes = theirs.length ? theirs : [...entry.themes];
    }
    source = sourceOf(next);
    asChosen = fields();
  }

  /** The fields as `choose` left them, to tell whether the person has changed one since. */
  let asChosen = "";
  const fields = () =>
    JSON.stringify([painting, creator, level, themes, adults, name, summary, tags, books, ties, note, ages, without, left]);
  askBeforeLeaving(() => source !== undefined && sent === undefined && fields() !== asChosen);

  const unread = $derived(own ? unreadIn(own, owned.all, books) : []);
  const begins = $derived(own !== undefined && beginsWith(own, owned.all));
  const hasNote = $derived(own !== undefined && keepsNote(own));
  /** The scene that is chosen, if it has a map. */
  let mapped = $state.raw<string>();
  $effect(() => {
    const scene = own?.kind === "scene" ? own.content.id : undefined;
    if (scene) void library.data.count("map", scene).then((many) => (mapped = many ? scene : undefined));
  });
  const hasMap = $derived(own?.kind === "scene" && own.content.id === mapped);
  const waiting = $derived((own?.kind === "story" && own.waiting) || 0);
  const attached = $derived(own ? booksOf(own, owned.all) : []);
  const makers = $derived.by(() => {
    if (!own) return [];
    const maps =
      goes ? makersOfMaps(goes, library.notes.taken, (item) => library.entry(item)) : [];
    return othersIn([...maps, ...makersOf(own, owned.all, books)], mine?.creators ?? []);
  });
  const highest = $derived(mine?.highest_level ?? "edge");
  const allowed = $derived(levels.filter(({ value }) => !isAbove(value, highest)));
  const mature = $derived(level === "nsfw" || level === "edge");
  /** The rule holds for the level that readers will see. */
  const needAges = $derived(mature || (correction?.level !== undefined && correction.level !== null && correction.level !== "sfw"));
  /** What others at this level wrote, as far as the reader's own choices show it. */
  const suggested = $derived(
    common(library.shown.filter((one) => one.level === level).map((one) => one.themes))
      .filter((one) => !themes.includes(one))
      .slice(0, 12),
  );
  const changedWords = (): Link["words"] => ({
    ...(name.trim() !== plain.name && { name: name.trim() }),
    ...(summary.trim() !== plain.summary && { summary: summary.trim() }),
    ...(tags.join("\n") !== plain.tags.join("\n") && { tags: [...tags] }),
    ...(Object.keys(ages).length && { ages: { ...ages } }),
    ...(without.length && { without: [...without] }),
  });

  // What goes along, made again after every change

  let made = $state.raw<Draft>();
  /** What the page shows is what would be sent. */
  let current = $state(false);
  let found = $state.raw<Found[]>();
  let couldNotLook = $state(false);
  /** Some personas or chats did not open. */
  let missed = $state(false);
  let sure = $state(false);
  let problem = $state("");
  let drawn = $state.raw<ReadonlyMap<string, Uint8Array<ArrayBuffer>>>(new Map());
  let urls = $state.raw<ReadonlyMap<string, string>>(new Map());
  let runs = 0;
  let mineToFind: Promise<Mine> | undefined;
  /** Goes up when a persona or a chat changes, because their words are looked for. */
  let mineChanged = $state(0);
  // svelte-ignore state_referenced_locally
  const unsubscribe = library.data.subscribe((changes) => {
    if (!changes.some(({ collection }) => ["persona", "chat", "message"].includes(collection))) return;
    mineToFind = undefined;
    mineChanged += 1;
  });

  $effect(() => {
    if (!own) return;
    // Everything that the readable copy is made from.
    void [mineChanged, owned.all, own, withCard, painting, books.length, ties.length, name, summary, tags, without.length, JSON.stringify(ages)];
    current = false;
    const run = ++runs;
    const wait = setTimeout(() => void untrack(() => make(run)), untrack(() => made) ? 350 : 0);
    return () => clearTimeout(wait);
  });

  /** Whether a small picture of the map stands on its card. */
  let withCard = $state(true);
  let card: { of: string; id: string } | undefined;
  let hasNoCard = $state(false);
  /** The story has no picture of its own, and the painted scene that stands in for it. */
  let noPicture = $state(false);
  let painting = $state("");
  /** Adds that picture to the draft. The same one for the same map. */
  async function withPicture(next: Draft): Promise<ReadonlyMap<string, Uint8Array<ArrayBuffer>>> {
    const { body } = next.story;
    const bare = barePlace(next.story);
    if (bare && painting) {
      const all = drawn.has(painting) ? drawn : await redrawAll(paintings, [painting]);
      bare.picture = next.pictures.length;
      next.pictures.push(painting);
      return new Map([[painting, all.get(painting)!]]);
    }
    if (body === "lorebook" || !("map" in body) || !withCard) return new Map();
    // A place that is hidden now may not stay in an older drawing.
    const of = JSON.stringify([body.map.maps, body.map.own, mapSecrets(next.story)]);
    const bytes = card?.of === of ? drawn.get(card.id) : await cardOf(next.story);
    hasNoCard = !bytes;
    if (!bytes) return new Map();
    if (card?.of !== of) card = { of, id: `card:${crypto.randomUUID()}` };
    body.map.picture = next.pictures.length;
    next.pictures.push(card.id);
    return new Map([[card.id, bytes]]);
  }

  async function make(run: number) {
    if (!own) return;
    problem = "";
    try {
      const next = draft(own, owned.all, books, changedWords(), link?.numbers, ties);
      // Those that are ticked keep their row, to be taken out again.
      others = [...next.tiesLeftOut, ...others.filter(({ id }) => ties.includes(id))].toSorted((a, b) => a.label.localeCompare(b.label));
      // Whoever said that they looked, saw something else.
      const card = await withPicture(next);
      if (run !== runs || gone) return;
      const seen = (one?: Draft) => JSON.stringify([one?.story, one?.pictures]);
      if (seen(next) !== seen(made)) sure = false;
      made = next;
      found = undefined;
      couldNotLook = false;
      const fresh = next.pictures.filter((id) => !drawn.has(id));
      if (fresh.length) {
        const own = await redrawAll(library.data, fresh.filter((id) => !card.has(id)));
        if (run !== runs || gone) return;
        const more = new Map([...own, ...[...card].filter(([id]) => !drawn.has(id))]);
        drawn = new Map([...drawn, ...more]);
        urls = new Map([
          ...urls,
          ...[...more].map(([id, bytes]) => [id, URL.createObjectURL(new Blob([bytes]))] as const),
        ]);
      }
      current = true;
      try {
        mineToFind ??= readMine(library.data);
        const own = await mineToFind;
        const all = await findPrivate(own, email, partsOf(next.story));
        if (run === runs) {
          found = all;
          missed = own.missed;
        }
      } catch {
        mineToFind = undefined;
        if (run === runs) couldNotLook = true;
      }
    } catch (error) {
      if (run !== runs || gone) return;
      if (error instanceof EngineError) problem = whyNotPublished(error.problem);
      else if (error instanceof PictureProblem) {
        problem = {
          offline: "A picture could not be fetched. Load the page again when you have a connection.",
          unreadable: "One of the pictures cannot be read. Replace it or take it out.",
          too_large: "One of the pictures is too large. Use a smaller one.",
        }[error.code];
      } else throw error;
    }
  }

  const parts = $derived(made ? partsOf(made.story) : []);
  const people = $derived(
    made
      ? peopleOf(made.story).map(({ number, name, picture, accent, age }) => {
          const src = picture === null ? undefined : urls.get(made!.pictures[picture]!);
          return {
            id: String(number),
            name: name || "Untitled",
            ...(src && { src }),
            ...(accent && { accent }),
            ...(age !== null && { age }),
          };
        })
      : [],
  );
  const young = $derived(needAges && !people.every(({ age }) => grown(age)));
  const undecided = $derived(found?.filter((one) => !left.includes(keyOf(one))) ?? []);
  const listed = $derived(undecided.slice(0, 20));

  const ready = $derived<Ready | undefined>(
    made && level && creator
      ? {
          creator,
          level,
          themes: level === "sfw" ? [] : [...themes],
          note: note.trim(),
          draft: made,
          drawn,
          known: link?.pictures ?? {},
          ...(before && { before }),
        }
      : undefined,
  );
  /** Why the server would refuse it, asked of the same code that it uses. */
  const refused = $derived.by(() => {
    if (!ready || young) return "";
    if (level === "edge" && !themes.length) return "";
    try {
      checkPublish(asPublish(ready));
      return "";
    } catch (error) {
      if (error instanceof EngineError) return whyNotPublished(error.problem);
      throw error;
    }
  });
  const isMap = $derived((before?.entry.kind ?? own?.kind) === "map");
  /** First it is described, then looked over. */
  let looking = $state(false);
  async function step(on: boolean) {
    looking = on;
    // Somebody who goes back may change what they looked at.
    if (!on) sure = false;
    await tick();
    document.querySelector("main")?.scrollTo(0, 0);
    top?.focus();
  }
  /** What still stands in the way, in the order it is on the page. */
  const toDescribe = $derived(
    [
      isMap && !name.trim() && "Give it a name",
      !creator && "Pick a pen name",
      !level && "Choose a level",
      level === "edge" && !themes.length && "Name at least one theme",
      young && "Give everyone an age of 18 or over",
      mature && !young && !adults && "Confirm that everyone is an adult",
    ].filter((one) => typeof one === "string"),
  );
  const missing = $derived(
    [
      ...toDescribe,
      unread.length > 0 && "Read over what the assistant wrote",
      undecided.length > 0 && "Decide about what was found",
      !sure && "Say that you have looked through it",
    ].filter((one) => typeof one === "string"),
  );
  const canSend = $derived(
    ready !== undefined && current && !openingMap && (found !== undefined || couldNotLook) && !missing.length && !refused && !problem,
  );

  const changes = $derived.by(() => {
    if (!before || !made) return undefined;
    const known = link?.pictures ?? {};
    const now = made.pictures.map((id) => {
      const old = known[id];
      return old !== undefined && before!.pictures.includes(old) ? old : id;
    });
    return differences(
      { parts: partsOf(before.story), pictures: before.pictures },
      { parts, pictures: now },
    );
  });
  const labels = (one: { level: LibraryLevel; themes: string[] }) =>
    [levelNames[one.level], ...one.themes].join(", ");

  // How it is shown

  const front = $derived(made && frontOf(made.story));
  const pictureOf = (number: number) => urls.get(made?.pictures[number] ?? "");
  const src = $derived(typeof front?.picture === "number" ? pictureOf(front.picture) : undefined);
  const penName = $derived(
    before?.entry.creator.name ?? mine?.creators.find(({ id }) => id === creator)?.name ?? "",
  );
  const shown = $derived(!before || !made ? undefined : before.entry.kind);
  const isPerson = $derived((shown ?? own?.kind) === "character");
  let spoiled = $state(false);
  /** Something on the map shows only to those who ask. */
  const hasSpoilers = $derived((made && mapSecrets(made.story)?.places.includes(true)) || false);
  /** Places that stay with the user, and those that stay because they lie in one. */
  const staying = $derived.by(() => {
    if (!goes || !offer || !made) return [];
    const many = mapsOf(made.story)?.places.length ?? 0;
    const texts = new Set(parts.flatMap(({ lines }) => lines.filter(({ label }) => label === "Place").map(({ text }) => text)));
    const all = offer.places.map(({ name }) => name || "Untitled");
    return many === all.length ? [] : [...new Set(all.filter((name) => !texts.has(name)))];
  });
  const groupOf = (group: string, book?: number) =>
    parts.filter((one) => one.group === group && (book === undefined || one.book === book));
  const namesOf = (some: readonly { title: string }[]) => {
    const names = some.slice(0, 4).map(({ title }) => title).join(", ");
    return some.length > 4 ? `${names} and ${some.length - 4} more` : names;
  };

  let gone = false;
  function letGo() {
    gone = true;
    for (const url of urls.values()) URL.revokeObjectURL(url);
  }

  let busy = $state(false);
  let failure = $state("");
  let naming = $state(false);
  const NEW = "new";
  let sent = $state<string>();
  /** What it was made from, until that is saved. */
  let unsaved = $state.raw<Link>();
  let top = $state<HTMLElement>();

  /** Kept with the user's encrypted data, and never sent. It is published by now, whatever happens here. */
  async function remember(note: Link) {
    try {
      await saveLink(library.data, note);
      unsaved = undefined;
    } catch {
      unsaved = note;
    }
  }

  async function send() {
    if (!ready || !own || !canSend) return;
    busy = true;
    failure = "";
    const item = ready;
    // Taken now, because the page stays open to changes while it is sent.
    const kept = { source: sourceOf(own), books: [...books], words: changedWords(), ...(goes && { pick: withoutNames(goes.pick) }) };
    try {
      const { id, pictures } = await sender.send(item);
      // From here on it must not look as if it could be sent again.
      sent = id;
      await remember({ item: id, ...kept, numbers: item.draft.numbers, pictures });
      void library.refresh();
      await tick();
      document.querySelector("main")?.scrollTo(0, 0);
      top?.focus();
    } catch (error) {
      failure = library.say(error, {
        bad_request: "The server did not take it. Look at the level and the themes, and try again.",
        forbidden: `Whoever runs this server lets your account publish nothing, or takes nothing above ${levelNames[highest]}.`,
        conflict: "It was updated from somewhere else in the meantime. Load this page again.",
        too_large: "There is no room for it. You can have 500 things and 512 MB in the library.",
        rate_limited: "That was a lot for one day. Try again tomorrow.",
        not_found: before
          ? "It is no longer in the library, so it cannot be updated."
          : "The pen name is gone. Pick another.",
      });
    } finally {
      busy = false;
    }
  }

  const foundWords = {
    email: "Your email, or a part of it, stands",
    persona: "A name you play under stands",
    chat: "Something from one of your chats stands",
  };
</script>

<div class={["page", { done: sent }]}>
  {#if sent}<Back />
  {:else if update}<WayBack label="What you published" href={address.libraryYours} />
  {:else}<Back />{/if}
  <h1 bind:this={top} tabindex="-1">
    {#if sent}It is on the shelf{:else if own && looking}Look it over{:else if before}A new version of <Shown text={before.entry.name} />{:else}Publish
      something{/if}
  </h1>

{#snippet card(href?: string)}
  {#if front}
    <div class="card">
      {#if level}<span class="badge"><LevelBadge {level} /></span>{/if}
      {#if isPerson}
        <div class="arch">
          <CharacterCard name={front.name} line={readable(front.summary, front.name)} {...src && { src }} {...href && { href }} />
        </div>
      {:else}
        <SceneCard title={front.name} line="by {penName || "…"}" src={src ?? (barePlace(made!.story) ? inn : undefined)} {...href && { href }} />
      {/if}
    </div>
  {/if}
{/snippet}

  {#if failed}
    <Notice look="problem">{failed} <Button small onclick={open}>Try again</Button></Notice>
  {:else if sent}
    {#if unsaved}
      {const note = $derived(unsaved)}
      <Notice look="warning" title="It is published, but your browser could not note what it was made from">
        Without that note, an update has to be put together from the start.
        <Button small onclick={() => remember(note)}>Try again</Button>
      </Notice>
    {/if}
    {@render card(address.libraryItem(sent))}
    <p>
      Your own copy stays private, and playing it changes nothing here. When you improve it, come back
      and publish a new version.
    </p>
    <div class="row">
      <Button look="main" href={address.libraryItem(sent)}>See it in the library</Button>
      <Button href={address.libraryYours}>What you published</Button>
    </div>
  {:else if !opened || !mine}<p role="status">Opening…</p>
  {:else if mine.stopped}
    <Notice look="warning" title="You cannot publish">
      Whoever runs this server has not opened publishing to your account, or has stopped it.
    </Notice>
  {:else if before && isAbove(before.entry.level, highest)}
    <Notice look="warning" title="This cannot be updated">
      This server now takes nothing above {levelNames[highest]}, and this is marked
      {levelNames[before.entry.level]}. It can stay as it is or be withdrawn.
    </Notice>
  {:else if !own}
    <p>
      {#if before}
        This browser does not know what it was made from, or that was deleted. Pick what the new
        version should be made from.
      {:else}
        Pick something you made. You see all of it before anything is sent, and everyone with an
        account here can read it afterwards.
      {/if}
    </p>
    <div class="find">
      {#if offered.length > 1}
        <Segments label="What to publish" options={offered} bind:value={() => from, (value) => (part = value)} />
      {/if}
      <div class="search"><SearchField label="Search what you have" bind:value={query} /></div>
    </div>
    {#if problem}<Notice look="problem">{problem}</Notice>{/if}
    {#if from === "map"}
      <p class="quiet">
        Pick the story that the map belongs to. Who is where, where you have been and your own signs
        never go along.
      </p>
      {#if openingMap}<p role="status">Opening the map…</p>{/if}
    {/if}
    {#if from === "story"}
      <p class="quiet">
        A story is published as a scene for others to begin. What was written while playing it, whom
        you play and your AI settings stay with you.
      </p>
    {/if}
    {#if choices.length}
      <LongList label="What you have" items={choices} key={(one) => sourceOf(one).id} rowHeight={68}>
        {#snippet row(one)}
          <button class="pick" type="button" disabled={openingMap}
            onclick={() => (from === "map" && one.kind === "story" ? openMaps(one.content.id) : choose(one))}>
            <span class="name">{nameOf(one) || "Untitled"}</span>
            <span class="line">{aboutOf(one)}</span>
          </button>
        {/snippet}
      </LongList>
    {:else if query.trim()}<p role="status">Nothing here with these words.</p>
    {:else if from === "character"}
      <Empty icon="people" title="No characters yet." line="Somebody you make shows up here, and others can then put them into their own stories.">
        <Button look="main" icon="add" href={address.somebody}>Somebody new</Button>
      </Empty>
    {:else if from === "lorebook"}
      <Empty icon="book" title="No lore yet." line="A lorebook you make or bring in shows up here.">
        <Button look="main" href={address.collection}>Go to Yours</Button>
      </Empty>
    {:else if from === "map"}
      <Empty icon="map" title="No maps yet." line="A map belongs to a story. Those of your stories that have one show up here.">
        <Button look="main" icon="stories" href={address.start}>Go to your stories</Button>
      </Empty>
    {:else}
      <Empty
        icon="stories"
        title={from === "scene" ? "No scenes yet." : "No stories yet."}
        line={from === "scene" ? "They arrive with the stories you try or copy." : "A story you wrote or tried shows up here."}
      >
        <Button look="main" icon="stories" href={address.start}>Pick a story</Button>
      </Empty>
    {/if}
  {:else if !looking}
    <p class="mut">Everyone with an account here can read it afterwards.</p>
    <div class="chosen">
      <span class={["small", { unlit: !src }]}>{#if src}<img {src} alt="" />{/if}</span>
      <div>
        <b><Shown text={name || nameOf(own) || "Untitled"} /></b>
        {#if penName}<span class="mut">As “<Shown text={penName} />”</span>{/if}
      </div>
      {#if !(link && before)}
        <Button small onclick={() => (source = undefined)}>Pick something else</Button>
      {/if}
    </div>
    {#if makers.length}
      <Notice look="warning" title="Someone else had a hand in it">
        It says that it was made by <Shown text={makers.join(", ")} />. Publish it only if they agree.
        Their name is not shown in the library.
      </Notice>
    {/if}
    {#if isMap || (hasMap && (!before || before.entry.kind === "scene"))}
      <section aria-labelledby="which">
        <h2 id="which">{isMap ? "What goes along" : "Its map"}</h2>
        {#if !isMap}
          <Switch
            label="The map goes along"
            hint="Whoever takes the scene begins with it. Without it, the map stays with you."
            bind:checked={() => withMap, (on) => void putMap(on)}
          />
          {#if openingMap}<p role="status">Opening the map…</p>{/if}
          {#if noMap}<Notice look="problem">{noMap}</Notice>{/if}
        {/if}
      {#if goes && ownMaps && offer && pick}
        {#if isMap && ownMaps.maps.length > 1 && !(link && before)}
          <Select
            label="Which map"
            options={ownMaps.maps.map(({ id, name }) => ({ value: id, label: name }))}
            bind:value={() => pick!.map, (map) => map && pickMap(map)}
          />
        {/if}
        {#if offer.in_spoiler}
          <Notice look="warning" title="This map lies in a place marked as a spoiler">
            In the library it stands by itself, so everybody sees it without asking.
          </Notice>
        {/if}
        {#if offer.maps.some(({ map, pictures }) => pictures.length && (map === pick!.map || pick!.inner.includes(map)))}
          <Notice title="The picture under the map stays with you">
            Others get the drawn map, as you see it below.
          </Notice>
        {/if}
        <PickMap {offer} bind:pick written={ownMaps.written} secret={ownMaps.secret} along={isMap ? undefined : "scene"} />
        {#if made && mapsOf(made.story)}
          <h3>What others will see</h3>
          <PublicMap story={made.story} spoilers={spoiled} picture={pictureOf} />
          {#if hasSpoilers}
            <Switch
              label="Show the spoilers"
              hint="Others see them only when they ask for them. Your list below has all of them."
              bind:checked={spoiled}
            />
          {/if}
          {#if isMap}
            <Switch
              label="A small picture of the map on its card"
              {...hasNoCard && withCard && { hint: "This browser could not draw it, so the card stays plain." }}
              bind:checked={withCard}
            />
          {/if}
        {/if}
      {/if}
      </section>
    {/if}

    <div class="fields">
      {#if !before}
        {#if mine.creators.length}
          <Select
            label="Published by"
            hint="Others see only this name. Whoever runs the server can see it is you."
            options={[
              ...(creator || naming ? [] : [{ value: "", label: "Pick a name", disabled: true }]),
              ...mine.creators.map(({ id, name }) => ({ value: id, label: name })),
              ...(mine.creators.length < 5 ? [{ value: NEW, label: "A new pen name…" }] : []),
            ]}
            bind:value={
              () => (naming ? NEW : creator),
              (value) => {
                naming = value === NEW;
                creator = naming ? "" : (value ?? "");
              }
            }
          />
        {/if}
        {#if naming || !mine.creators.length}
          <PenNames
            {library}
            ondone={({ id }) => {
              creator = id;
              naming = false;
            }}
          />
        {/if}
      {/if}
      <TextField label="Name" maxlength={100} autocomplete="off" bind:value={name} />
      <!-- One line in the library, however it is written here. -->
      <TextArea
        label="In a few words"
        maxlength={300}
        rows={2}
        bind:value={() => summary, (words) => (summary = words.replace(/\s*\n\s*/g, " "))}
      />
      {#if noPicture}
        <fieldset class="paintings">
          <legend>A picture for it</legend>
          {#each [{ id: "", name: "None", src: "" }, ...painted] as { id, name, src } (id)}
            <label>
              <input type="radio" name="painting" value={id} bind:group={painting} />
              <span class={["small", { unlit: !src }]}>{#if src}<img {src} alt="" />{/if}</span>
              <span>{name}</span>
            </label>
          {/each}
        </fieldset>
        <p class="mut">It has none of its own. These come with the app.</p>
      {/if}
      <WordsField
        label="Tags"
        placeholder="Add a tag"
        words={tags}
        onchange={(words) => (tags = tidy(words).slice(0, 12))}
      />
      {#if tagsLeftOut.length}
        <p class="mut">
          The library has no spelling or no room for these tags: <Shown text={tagsLeftOut.join(", ")} />.
        </p>
      {/if}
      <p class="mut">What you change here is for the library only. Your own stays as it is.</p>
    </div>

    <section aria-labelledby="level">
      <h2 id="level">Who should come across it?</h2>
      {#if correction?.level}
        <Notice>
          Whoever runs this server marked it {levelNames[correction.level]}. Readers see at least that
          level, whatever you pick.
        </Notice>
      {/if}
      <div>
        <Segments
          label="Level"
          options={allowed}
          bind:value={() => level as LibraryLevel, (value) => (level = value)}
          onchange={() => (adults = false)}
        />
      </div>
      <!-- What each one means, until one is chosen. -->
      {#each allowed.filter(({ value }) => !level || value === level) as { value, label, about } (value)}
        <p class="mut">{#if !level}<b>{label}.</b>{/if} {about}</p>
      {/each}
      {#if highest !== "edge"}
        <p class="mut">This server takes nothing above {levelNames[highest]}.</p>
      {/if}
      {#if mature || needAges}
        <div class="more">
          {#if mature}
            <WordsField
              label={level === "edge" ? "Themes, so people can steer clear" : "Themes, if it has any"}
              placeholder="In your own words"
              words={themes}
              onchange={(words) => (themes = tidy(words).slice(0, 12))}
            />
            <Labels
              label="Used by others. The same word lets people hide it:"
              words={suggested}
              onpick={(word) => (themes = tidy([...themes, word]).slice(0, 12))}
            />
          {/if}
          {#if people.length}
            <AgesField
              label="How old is everyone?"
              {people}
              onchange={(id, age) => {
                const { [Number(id)]: _, ...others } = ages;
                ages = age === undefined ? others : { ...others, [Number(id)]: age };
              }}
            />
          {/if}
          {#if mature}
            <Switch
              look="box"
              label="Everyone in it is an adult, also people who are only mentioned"
              bind:checked={adults}
            />
          {/if}
        </div>
      {/if}
    </section>

    {#if problem}<Notice look="problem">{problem}</Notice>{/if}
    {#if toDescribe.length}<p class="mut" role="status">Still to do: {toDescribe.join(". ")}.</p>{/if}
    <div class="row">
      <Button look="main" disabled={toDescribe.length > 0 || !made} onclick={() => step(true)}>Look it over</Button>
      <Button href={update ? address.libraryYours : address.library}>Not yet</Button>
    </div>
  {:else}
    <div><Button small icon="back" onclick={() => step(false)}>Change how it is described</Button></div>
    <Notice title="This makes a copy that others can read">
      Everyone on this server can read and copy it, also people who join later, and so can whoever runs it. Your chats and the
      characters you play never go along. Nothing is sent before you press Publish.
    </Notice>
    <section aria-labelledby="front">
      <h2 id="front">How it will look</h2>
      {@render card()}
    </section>

    <section aria-labelledby="private">
      <h2 id="private">Look at this first</h2>
      <Drafted data={library.data} {unread} />
      {#if couldNotLook}
        <Notice look="warning">
          Your chats could not be searched, so look for private things yourself.
        </Notice>
      {:else if !found}
        <p role="status">{problem ? "Not looked at yet." : "Looking for your private things in it…"}</p>
      {:else if undecided.length}
        {#each listed as one (keyOf(one))}
          <div class="found">
            <p><b>{foundWords[one.what]}</b> in <Shown text={one.at} />:</p>
            <blockquote>
              <Shown text={one.around[0]} /><mark><Shown text={one.words} /></mark><Shown text={one.around[1]} />
            </blockquote>
            <div class="row">
              {#if one.canGive}
                <Button small look="main" onclick={() => (without = [...without, one.words])}>
                  Name whoever plays instead
                </Button>
              {/if}
              <Button small onclick={() => (left = [...left, keyOf(one)])}>Leave it</Button>
            </div>
          </div>
        {/each}
        {#if listed.length > 1}
          <div>
            <Button small onclick={() => (left = [...left, ...listed.map(keyOf)])}>
              {listed.length < undecided.length ? "Leave these" : "Leave all"} {listed.length}
            </Button>
          </div>
        {/if}
        {#if listed.length < undecided.length}
          <p class="mut">{undecided.length - listed.length} more come after these.</p>
        {/if}
        <p class="mut">To change it in another way, change your own first and come back.</p>
      {:else}
        <p class="fine">
          <Icon name="done" size={18} />Nothing {found.length ? "else " : ""}of yours was found{missed
            ? " in what could be searched."
            : ": no email, no names you play, nothing copied from your chats."}
        </p>
      {/if}
      {#if found && missed}
        <Notice look="warning">
          Some of your personas or chats could not be opened, so they were not searched. Look for
          private things from them yourself.
        </Notice>
      {/if}
      {#if without.length}
        <div class="row">
          <p class="mut">
            {"{{user}}"} stands for whoever plays, in place of: <Shown text={without.join(", ")} />.
          </p>
          <Button small icon="undo" onclick={() => (without = [])}>Put the names back</Button>
        </div>
      {/if}
    </section>

    {#if changes && before}
      <section aria-labelledby="changes">
        <h2 id="changes">What changes</h2>
        {#if level && labels(before.entry) !== labels({ level, themes: level === "sfw" ? [] : themes })}
          <p>
            Was marked <Shown text={labels(before.entry)} />. Becomes
            <Shown text={labels({ level, themes: level === "sfw" ? [] : themes })} />.
          </p>
        {/if}
        {#if changes.length}<Differences all={changes} />
        {:else}<p>Nothing in the texts, the settings or the pictures.</p>{/if}
        <TextArea
          label="What is new"
          hint="People who took a copy see this. It can stay empty."
          maxlength={500}
          rows={3}
          bind:value={note}
        />
      </section>
    {/if}

    <section aria-labelledby="all">
      <h2 id="all">Everything that goes along</h2>
      {#if made}
        {const first = $derived(groupOf("front"))}
        {const cast = $derived(groupOf("cast"))}
        {const kinds = $derived(groupOf("kind"))}
        {#if first.length}
          <Row icon={isPerson ? "person" : isMap ? "map" : "place"} title={first[0]!.title} line={first[0]!.what} open>
            <StoryView parts={first} plain whole picture={pictureOf} />
          </Row>
        {/if}
        {#each groupOf("map") as map (map.key)}
          <Row icon="map" title={map.title} line={map.what} open>
            <StoryView parts={[map]} plain whole picture={pictureOf} />
          </Row>
        {/each}
        {#if cast.length}
          <Row
            icon="people"
            title={cast.length === 1 ? "1 character" : `${cast.length} characters`}
            line={namesOf(cast)}
            open
          >
            <StoryView parts={cast} whole picture={pictureOf} />
          </Row>
        {/if}
        {#each groupOf("book") as book (book.key)}
          {const lore = $derived(groupOf("lore", book.book))}
          <Row
            icon="book"
            title="{book.title}, {lore.length === 1 ? '1 entry' : `${lore.length} entries`}"
            line={namesOf(lore)}
            open
          >
            <StoryView parts={[book, ...lore]} whole picture={pictureOf} />
          </Row>
        {/each}
        {#if kinds.length}
          <Row icon="tag" title="Kinds of your own" line={namesOf(kinds)} open>
            <StoryView parts={kinds} whole picture={pictureOf} />
          </Row>
        {/if}
      {/if}
      {#each attached as { book, pieces } (book.id)}
        <div class="own">
          <Switch
            label="{book.name || 'Untitled'}, {pieces.length === 1 ? '1 entry' : `${pieces.length} entries`}"
            hint="A lorebook that belongs to it. Goes along only if you say so."
            bind:checked={
              () => books.includes(book.id),
              (on) => (books = on ? [...books, book.id] : books.filter((id) => id !== book.id))
            }
          />
        </div>
      {/each}
      {#if others.length && !isMap}<div class="own"><TieTicks ties={others} bind:ticked={ties} /></div>{/if}
      {#if made && isMap}
        <Row
          icon="lock"
          title="Stays with you"
          line={["who is where", "your signs", ...(staying.length ? [staying.length === 1 ? "1 place" : `${staying.length} places`] : [])].join(", ")}
        >
          <p>
            Who is where, where people walk and live, what you took off the map, the signs you stuck on
            it, your brushes, the picture under the map, and the story itself.
          </p>
          {#if staying.length}
            <p>
              These places, with everything on the map that belongs to them, and whatever lies inside
              them: <Shown text={staying.join(", ")} />
            </p>
          {/if}
          {#if made.leftOut.length}<p>Texts for no AI: <Shown text={made.leftOut.join(", ")} /></p>{/if}
          {#if made.tiesLeftOut.length}<p>Connections to somebody who doesn’t come along: <Shown text={made.tiesLeftOut.map(({ label }) => label).join("; ")} /></p>{/if}
        </Row>
      {:else if made && (made.leftOut.length || made.tiesLeftOut.length || begins || hasNote || hasMap || waiting)}
        {const kept = $derived([
          made.leftOut.length === 1 && "1 text for no AI",
          made.leftOut.length > 1 && `${made.leftOut.length} texts for no AI`,
          made.tiesLeftOut.length === 1 && "1 connection to somebody who doesn’t come along",
          made.tiesLeftOut.length > 1 && `${made.tiesLeftOut.length} connections to others who don’t come along`,
          begins && "what characters begin with in the Ledger",
          hasNote && "your author's note",
          staying.length > 0 && (staying.length === 1 ? "1 place" : `${staying.length} places`),
          hasMap && !goes && "the map",
          waiting > 0 && thingsWaiting(waiting),
        ])}
        <Row icon="lock" title="Stays with you" line={kept.filter(Boolean).join(", ")}>
          {#if made.leftOut.length}<p>Texts for no AI: <Shown text={made.leftOut.join(", ")} /></p>{/if}
          {#if made.tiesLeftOut.length}<p>Connections to somebody who doesn’t come along: <Shown text={made.tiesLeftOut.map(({ label }) => label).join("; ")} /></p>{/if}
          {#if begins}
            <p>What characters begin a new story with in the Ledger, and their outfits.</p>
          {/if}
          {#if hasNote}<p>Your author's note, which tells an AI what to do.</p>{/if}
          {#if hasMap && !goes}<p>The map of the scene. Whoever takes the scene begins without it.</p>{/if}
          {#if goes}
            <p>Of the map: what you took off it, the signs you stuck on it, your brushes and the picture under it.</p>
          {/if}
          {#if staying.length}
            <p>
              These places, with everything on the map that belongs to them, and whatever lies inside
              them: <Shown text={staying.join(", ")} />
            </p>
          {/if}
          {#if waiting}
            <p>What you wished for in this story, and secrets that would come out, until they have.</p>
          {/if}
        </Row>
      {/if}
    </section>

    <section class="end">
      <Switch
        look="box"
        label="I have looked through it"
        hint="You can take it out again at any time. Copies that people already made stay theirs."
        bind:checked={sure}
      />
      {#if problem || refused}<Notice look="problem">{problem || refused}</Notice>{/if}
      {#if failure}<Notice look="problem">{failure}</Notice>{/if}
      {#if missing.length}<p class="mut" role="status">Still to do: {missing.join(". ")}.</p>{/if}
      <div class="row">
        <Button look="main" {busy} disabled={!canSend} onclick={send}>
          {before ? "Publish the new version" : "Publish"}
        </Button>
        <Button href={update ? address.libraryYours : address.library}>Not yet</Button>
      </div>
    </section>
  {/if}
</div>

<style>
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    max-width: 800px;
  }
  .page > div:not(.find) {
    justify-self: start;
  }
  h1,
  p {
    margin: 0;
    overflow-wrap: anywhere;
  }
  h1:focus {
    outline: none;
  }
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
    padding-top: 20px;
  }
  h2 {
    margin: 0;
  }
  .badge {
    position: absolute;
    z-index: 1;
    top: 8px;
    right: 8px;
  }
  .card {
    position: relative;
    width: 100%;
    max-width: 300px;
  }
  .arch {
    max-width: 200px;
  }
  .chosen {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .chosen > div {
    display: grid;
    flex: 1 1 150px;
    min-width: 0;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .chosen b {
    font: 700 18px/1.2 var(--head);
  }
  .small {
    flex: none;
    width: 60px;
    height: 60px;
    overflow: hidden;
    border-radius: var(--r-pic);
  }
  .paintings {
    display: flex;
    gap: 10px;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
    overflow-x: auto;
    scrollbar-width: thin;
  }
  .paintings legend {
    padding: 0 0 6px;
    font: 600 var(--label-size) / 1.3 var(--knob-font);
  }
  .paintings label {
    position: relative;
    flex: none;
    width: 104px;
    padding: 5px 5px 8px;
    font-size: 14px;
    line-height: 1.25;
    text-align: center;
    cursor: pointer;
  }
  .paintings .small {
    display: block;
    width: 94px;
    height: 70px;
    margin-bottom: 6px;
  }
  .paintings input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .paintings :checked + .small {
    outline: 3px solid var(--acc);
    outline-offset: 1px;
  }
  .paintings :checked ~ span:last-child {
    font-weight: 700;
  }
  .paintings label:has(:focus-visible) {
    outline: 2px solid var(--ink);
    outline-offset: -2px;
  }
  .small img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: 50% 20%;
  }
  .fields,
  .more {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
  .found {
    padding: 14px 16px;
    border-left: 4px solid var(--brass);
    background: var(--panel);
    overflow-wrap: anywhere;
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
  .row,
  .find {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }
  .search {
    flex: 1 1 240px;
  }
  .own {
    padding: 14px 4px;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .mut,
  .quiet {
    color: var(--mut);
    font-size: 15px;
  }
  .pick {
    display: grid;
    align-content: center;
    width: 100%;
    height: 62px;
    padding: 0 12px;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
    text-align: left;
  }
  .pick:hover {
    background: linear-gradient(90deg, #0000, var(--soft) 12% 88%, #0000);
  }
  .name {
    font: 700 18px/1.2 var(--head);
  }
  .name,
  .line {
    overflow: hidden;
    max-width: 100%;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .line {
    color: var(--mut);
    font-size: 14px;
  }
</style>
