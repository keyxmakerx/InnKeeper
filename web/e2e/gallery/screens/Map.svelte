<script lang="ts">
  import { untrack } from "svelte";
  import Things from "../../../src/app/map/Things.svelte";
  import Button from "../../../src/ui/Button.svelte";
  import Dialog from "../../../src/ui/Dialog.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import IconButton from "../../../src/ui/IconButton.svelte";
  import { type Ground, kindOf } from "../../../src/ui/ground";
  import { entryOf } from "../../../src/ui/map-things";
  import type { Brush, MapPerson, MapPlace, Mix, Painted, Room, Scenery, Sowable, Spot, Way } from "../../../src/ui/map";
  import { type OwnTheme, type ThemeId, themeOf, themes } from "../../../src/ui/map-themes";
  import MapActions from "../../../src/ui/MapActions.svelte";
  import MapBar from "../../../src/ui/MapBar.svelte";
  import MapBrush from "../../../src/ui/MapBrush.svelte";
  import MapDraft from "../../../src/ui/MapDraft.svelte";
  import MapLook from "../../../src/ui/MapLook.svelte";
  import Notice from "../../../src/ui/Notice.svelte";
  import OptionCards from "../../../src/ui/OptionCards.svelte";
  import Segments from "../../../src/ui/Segments.svelte";
  import StoryMap from "../../../src/ui/StoryMap.svelte";
  import Switch from "../../../src/ui/Switch.svelte";
  import TextField from "../../../src/ui/TextField.svelte";
  import { toast } from "../../../src/ui/toasts.svelte.ts";
  import painted from "./art/map.webp";
  import { faces } from "./data";
  import { addRooms, big, holds, type Kept, laid as crowded, maps, onPicture, usual, walkIn, withDoors } from "./land";
  import { personas } from "./players";

  type Look = "picture" | "drawn" | "solid";
  type Props = { look?: Look; on?: string; editing?: boolean; everyone?: boolean; large?: "big" | "laid" | "usual"; theme?: ThemeId; painting?: boolean };
  let { look: begins = "drawn", on = "saltmarsh", editing: edits = false, everyone: shows = false, large, theme: dressed, painting: paints = false }: Props = $props();

  let all = $state.raw<Record<string, Kept>>(untrack(() => (dressed ? { ...maps, [on]: { ...maps[on]!, theme: dressed } } : begins === "picture" ? { ...maps, saltmarsh: { ...maps["saltmarsh"]!, moved: onPicture } } : maps)));
  let at = $state(untrack(() => on));
  const kept = $derived(large ? { big, laid: crowded, usual }[large] : all[at]!);
  let before = $state.raw<Kept[]>([]);
  function change(next: Partial<Kept>, again = false) {
    if (!again) before = [...before.slice(-60), kept];
    all = { ...all, [at]: { ...kept, ...next } };
  }
  function undo() {
    const last = before.at(-1)!;
    at = last.id;
    all = { ...all, [last.id]: last };
    before = before.slice(0, -1);
    picked = undefined;
  }

  let map = $state<StoryMap>();
  let look = $state<Look>(untrack(() => begins));
  let rich = $state(false);
  /** The town stands upright for a phone, and its picture lies on its side. */
  function lookAs(next: Look) {
    if ((next === "picture") !== (look === "picture")) all = { ...all, saltmarsh: { ...all["saltmarsh"]!, moved: next === "picture" ? onPicture : maps["saltmarsh"]!.moved } };
    look = next;
  }
  let list = $state<"map" | "list">("map");
  let everyone = $state(untrack(() => shows));
  let walks = $state(true);
  let open = $state<string>();
  let floor = $state<string>();
  let editing = $state(untrack(() => edits));
  let picked = $state<string>();
  let brush = $state.raw<Brush>({ hold: "things", mix: [{ id: "trees", many: true }], apart: "usual", alike: false, ground: "water", colour: "leaf", wide: 0.6, wipe: false });
  let painting = $state(untrack(() => paints));
  let choosing = $state(false);
  function use(what: "shape" | "thing" | "colour" | "picture" | "rub") {
    if (what === "thing" || what === "picture") return void (choosing = true);
    picked = undefined;
    brush = { ...brush, wipe: what === "rub", ...(what === "rub" ? {} : { hold: what === "shape" ? "ground" : "colour" }) };
    painting = true;
  }
  /** What stands here, as a stored map would say it. */
  const standing = $derived({ things: kept.scenery.map(({ id, kind, form = "" }) => ({ id, thing: entryOf(form)?.thing ?? { trees: "tall_plant", house: "dwelling" }[kind as string] ?? "other", form, colour: "", at: [0, 0], size: 100, turn: 0, floor: "" })) } as Pick<Ground, "things">);
  let moving = $state(false);
  let settings = $state(false);
  let naming = $state<string>();
  let shaping = $state<string>();
  let name = $state("");

  function visit(id: string) {
    at = id;
    open = picked = floor = undefined;
  }
  function make(place: MapPlace) {
    const id = `map-${place.id}`;
    change({ places: kept.places.map((one) => (one.id === place.id ? { ...one, map: { inside: 0 } } : one)) });
    holds[place.id] = id;
    all = { ...all, [id]: { id, name: place.name, inside: kept.id, indoors: true, theme: kept.theme, places: [], ways: [], moved: {}, scenery: [], floors: [{ id: "Ground floor", name: "Ground floor" }], rooms: [], stairs: [] } };
    visit(id);
    editing = true;
  }

  /** Where the story has them. A message comes every few seconds here, as if somebody were playing. */
  type Going = { at: string; to?: string; done: number; of: number; stays: number };
  const still = (at: string, stays = 3): Going => ({ at, done: 0, of: 1, stays });
  let going = $state<Record<string, Record<string, Going>>>({
    saltmarsh: { wren: still("lantern"), tam: { at: "lantern", to: "harbour", done: 0.3, of: 3, stays: 0 }, osric: { at: "light", to: "chapel", done: 0.2, of: 4, stays: 0 } },
    school: { wren: still("library", 4), tam: { at: "music-room", to: "canteen", done: 0.1, of: 3, stays: 0 }, ivo: { at: "assembly-hall", to: "classroom", done: 0.1, of: 4, stays: 0 } },
  });
  const wishes: Record<string, Record<string, string[]>> = {
    saltmarsh: { wren: ["market", "lantern", "stones", "lantern"], tam: ["harbour", "market", "wood", "lantern"], osric: ["chapel", "light"] },
    school: { wren: ["canteen", "library"], tam: ["canteen", "music-room", "observatory"], ivo: ["classroom", "office", "assembly-hall"] },
  };
  const turns: Record<string, number> = { wren: 0, tam: 1, osric: 1, ivo: 1 };
  const nameOf = (id: string) => kept.places.find((one) => one.id === id)?.name.replace(/^The /, "the ") ?? "";
  const ivo = { ...faces.ivo, id: "ivo", name: "Ivo", accent: "purple" as const };
  const wren = { ...faces.wren, id: "wren", name: "Wren" };
  const people = $derived.by<MapPerson[]>(() => {
    const walk = (one: Omit<MapPerson, "place">): MapPerson[] => {
      const { at: place, to, done } = going[at]![one.id]!;
      if (![place, to ?? place].every((id) => kept.places.some((each) => each.id === id))) return [];
      const path = to && kept.indoors ? walkIn(kept, place, to) : undefined;
      return [{ ...one, place, ...(to ? { heading: { to, done, ...(path ? { path } : {}) } } : {}) }];
    };
    const stand = (one: MapPerson) => (kept.places.some((each) => each.id === one.place) ? [one] : []);
    if (at === "world") return stand({ ...personas.mara, place: "saltmarsh", self: true });
    if (at === "inn") return [...stand({ ...personas.mara, place: "common-room", self: true }), ...stand({ ...wren, place: "kitchen" })];
    if (at === "school") return [...stand({ ...personas.mara, place: "assembly-hall", self: true }), ...walk(wren), ...walk(personas.tam), ...walk(ivo)];
    if (at !== "saltmarsh" || large) return [];
    return [
      ...stand({ ...personas.mara, place: "lantern", self: true }),
      ...walk(wren),
      ...walk(personas.tam),
      ...(everyone ? walk({ ...faces.osric, id: "osric", name: "Osric", revealed: true }) : []),
      ...stand(everyone ? { ...ivo, place: "chapel", revealed: true } : { ...ivo, place: "market", seen: "Day 2, morning" }),
      ...stand({ id: "ottoline", name: "Ottoline", src: faces.ottoline.src, accent: "teal", place: "mill", said: true }),
      ...(everyone ? [{ ...personas.dario, place: "", revealed: true, somewhere: true }] : []),
    ];
  });
  function message() {
    if (document.hidden || editing || settings || !walks) return;
    for (const [id, one] of Object.entries(going[at] ?? {})) {
      const wish = wishes[at]![id]!;
      if (one.to) {
        one.done = Math.min(1, one.done + 1 / one.of);
        if (one.done === 1) Object.assign(one, { at: one.to, to: undefined, stays: 1 + Math.floor(Math.random() * 4) });
      } else if (one.stays-- <= 0) {
        const to = wish[turns[id]! % wish.length]!;
        turns[id]! += 1;
        if (to === one.at) continue;
        Object.assign(one, { to, done: 0, of: 2 + Math.floor(Math.random() * 2) });
      }
    }
  }
  $effect(() => {
    const timer = setInterval(message, 3500);
    return () => clearInterval(timer);
  });

  // Changing it. Every step gives a new map, and the old one is what Undo brings back.
  const level = $derived(floor ?? kept.floors.find((one) => kept.places.some((place) => place.id === people.find((each) => each.self)?.place && place.floor === one.id))?.id ?? kept.floors[0]?.id);
  const roomOf = (id: string) => kept.rooms.find((one) => one.id === id || one.place === id);
  function shift(id: string, spot: Spot) {
    const room = roomOf(id);
    if (room) {
      const [dx, dy] = [spot.x - room.x - room.wide / 2, spot.y - room.y - room.deep / 2].map((one) => Math.round(one * 10) / 10) as [number, number];
      // What lies in a room moves with it.
      const within = (one: Room) => one === room || (one.high !== undefined && room.high === undefined && one.floor === room.floor && one.x >= room.x - 0.05 && one.y >= room.y - 0.05 && one.x + one.wide <= room.x + room.wide + 0.05 && one.y + one.deep <= room.y + room.deep + 0.05);
      return withDoors({ ...kept, rooms: kept.rooms.map((one) => (within(one) ? { ...one, x: one.x + dx, y: one.y + dy } : one)) });
    }
    if (kept.stairs.some((one) => one.id === id)) return { ...kept, stairs: kept.stairs.map((one) => (one.id === id ? { ...one, ...spot } : one)) };
    if (kept.places.some((one) => one.id === id)) return { ...kept, moved: { ...kept.moved, [id]: spot } };
    return { ...kept, scenery: kept.scenery.map((one) => (one.id === id ? { ...one, ...spot } : one)) };
  }
  function add(what: "place" | "room" | "part" | "stairs" | "floor" | Scenery["kind"], count: number, form = "") {
    const id = crypto.randomUUID();
    const was = picked ? map?.spotOf(picked) : undefined;
    const middle = map!.centre();
    // The nearest spot with room around it.
    const taken = [...kept.scenery, ...kept.places.flatMap((one) => map?.spotOf(one.id) ?? [])];
    const from = was ?? middle;
    let spot = from;
    for (let ring = 0; ring < 60; ring++) {
      const far = 0.08 * ring;
      const at = { x: from.x + far * Math.cos(ring * 2.4), y: from.y + far * Math.sin(ring * 2.4) };
      spot = at;
      if (taken.every((one) => Math.hypot(one.x - at.x, one.y - at.y) > 0.55)) break;
    }
    const home = level!;
    if (what === "room") {
      const made = addRooms(kept, home, count);
      change(made.kept);
      picked = made.first;
    } else if (what === "part") {
      const room = (picked && roomOf(picked)) || kept.rooms.find((one) => one.place && one.floor === home);
      if (!room) return void toast("Add a room first. A platform lies in a room.");
      change({ rooms: [...kept.rooms, { id, x: room.x + 0.1, y: room.y + 0.1, wide: Math.max(0.4, room.wide - 0.2), deep: Math.max(0.3, room.deep / 3), floor: home, high: 2 }] });
      picked = id;
    } else if (what === "stairs") {
      const index = kept.floors.findIndex((one) => one.id === home);
      const other = kept.floors[index + 1] ?? kept.floors[index - 1];
      if (!other) return void toast("Stairs need a second floor. “Floor” makes one.");
      const hall = kept.rooms.find((one) => !one.place && one.high === undefined && one.floor === home);
      change({ stairs: [...kept.stairs, { id, ...(hall ? { x: hall.x + 0.3, y: hall.y + hall.deep / 2 } : middle), floors: [home, other.id] }] });
      picked = id;
    } else if (what === "floor") addFloor("above");
    else if (what === "place") {
      change({ places: [...kept.places, { id, name: "New place", icon: "place", building: "house", been: "Day 3, evening" }], moved: { ...kept.moved, [id]: spot } });
      picked = id;
    } else {
      change({ scenery: [...kept.scenery, { id, kind: what, ...(form ? { form } : {}), ...spot }] });
      picked = id;
    }
  }
  const ordinal = (count: number) => `${count}${["th", "st", "nd", "rd"][count % 100 > 10 && count % 100 < 14 ? 0 : count % 10] ?? "th"} floor`;
  function newFloor(from: Kept, where: "above" | "below"): { kept: Kept; id: string } {
    const taken = new Set(from.floors.map((one) => one.name));
    let name = where === "below" ? "Cellar" : ordinal(1);
    for (let count = 2; taken.has(name); count++) name = where === "below" ? `Cellar ${count}` : ordinal(count);
    const one = { id: name, name };
    const top = from.floors.at(-1)?.id;
    const stairs = where === "above" ? from.stairs.map((each) => (each.floors.includes(top!) ? { ...each, floors: [...each.floors, name] } : each)) : from.stairs;
    return { kept: { ...from, floors: where === "above" ? [...from.floors, one] : [one, ...from.floors], stairs }, id: name };
  }
  function addFloor(where: "above" | "below") {
    const made = newFloor(kept, where);
    change(made.kept);
    floor = made.id;
    picked = undefined;
  }
  const far = { loose: 0.75, usual: 0.45, close: 0.28 };
  const sowable: Sowable[] = [
    { id: "trees", kind: "trees", label: "Trees" }, { id: "hill", kind: "hill", label: "Hills" }, { id: "house", kind: "house", label: "Houses" },
    { id: "fire", kind: "fire", label: "Fires" }, { id: "well", kind: "well", label: "Wells" }, { id: "lamp", kind: "lamp", label: "Lamps" },
  ];
  const mixes: Mix[] = [
    { id: "village", name: "Village", mix: [{ id: "house", many: true }, { id: "trees", many: false }, { id: "lamp", many: false }] },
    { id: "wood", name: "Old wood", own: true, mix: [{ id: "trees", many: true }, { id: "well", many: false }] },
  ];
  let laid: Painted | undefined;
  function paint(spot: Spot, begins: boolean) {
    const { hold, wide, wipe, mix, apart, ground, colour } = brush;
    const painted = kept.painted ?? [];
    const near = (one: Spot) => Math.hypot(one.x - spot.x, one.y - spot.y) < wide / 2 + 0.12;
    if (hold === "things") {
      // The rubber takes only what a brush laid.
      if (wipe) return change({ scenery: kept.scenery.filter((one) => !one.sown || !near(one)) }, !begins);
      const often = mix.flatMap((one) => (one.many ? [one.id, one.id, one.id] : [one.id]) as Scenery["kind"][]);
      const fresh: Scenery[] = [];
      for (let tries = 0; tries < 1 + wide * 10; tries++) {
        const [turn, off] = [Math.random() * Math.PI * 2, (Math.sqrt(Math.random()) * wide) / 2];
        const at = { x: spot.x + off * Math.cos(turn), y: spot.y + off * Math.sin(turn) };
        if ([...kept.scenery, ...fresh].every((one) => Math.hypot(one.x - at.x, one.y - at.y) > far[apart])) fresh.push({ id: crypto.randomUUID(), kind: often[Math.floor(Math.random() * often.length)]!, sown: true, size: 0.85 + Math.random() * 0.3, ...at });
      }
      return change({ scenery: [...kept.scenery, ...fresh] }, !begins);
    }
    if (wipe) {
      const left = painted.flatMap((one) => {
        if (hold === "colour" ? !one.colour : !one.ground) return [one];
        const pieces: Spot[][] = [[]];
        for (const at of one.line) if (Math.hypot(at.x - spot.x, at.y - spot.y) < (wide + one.wide) / 2) pieces.push([]); else pieces.at(-1)!.push(at);
        return pieces.filter((piece) => piece.length).map((line, index) => ({ ...one, id: index ? crypto.randomUUID() : one.id, line }));
      });
      return change({ painted: left }, !begins);
    }
    laid = begins || !laid ? { id: crypto.randomUUID(), wide, line: [spot], ...(hold === "colour" ? { colour } : { ground }) } : { ...laid, line: [...laid.line, spot] };
    change({ painted: [...painted.filter((one) => one.id !== laid!.id), laid] }, !begins);
  }
  function takeOff(id: string) {
    const room = roomOf(id);
    const gone = room?.place ?? id;
    change(withDoorsIn({
      ...kept,
      places: kept.places.filter((one) => one.id !== gone),
      rooms: kept.rooms.filter((one) => one !== room),
      ways: kept.ways.filter((one) => !one.includes(gone)),
      stairs: kept.stairs.filter((one) => one.id !== id),
      scenery: kept.scenery.filter((one) => one.id !== id),
    }));
    picked = undefined;
    toast("It is off the map. Undo brings it back.");
  }
  const withDoorsIn = (next: Kept) => (next.indoors ? withDoors(next) : next);
  let joining = $state<string>();
  $effect(() => {
    if (!joining || !picked || picked === joining) return;
    untrack(() => {
      const [a, b] = [joining!, picked!];
      joining = undefined;
      if (!kept.places.some((one) => one.id === b)) return;
      const same = (one: Way) => one.includes(a) && one.includes(b);
      change({ ways: kept.ways.some(same) ? kept.ways.filter((one) => !same(one)) : [...kept.ways, [a, b]] });
      change({ ways: kept.ways.some(same) ? kept.ways.filter((one) => !same(one)) : [...kept.ways, [a, b]] });
    });
  });
  function actions(id: string) {
    const place = kept.places.find((one) => one.id === id);
    const room = roomOf(id);
    const off = { icon: "remove" as const, label: "Take off", onpick: () => takeOff(id) };
    const call = { icon: "edit" as const, label: "Name", onpick: () => { name = place?.name ?? ""; naming = id; } };
    if (room?.high !== undefined) {
      const by = (high: number) => change({ rooms: kept.rooms.map((one) => (one === room ? { ...one, high } : one)) });
      return [{ icon: "up" as const, label: "Higher", off: room.high >= 8, onpick: () => by(room.high! + 1) }, { icon: "down" as const, label: "Lower", off: room.high <= -4, onpick: () => by(room.high! - 1) }, off];
    }
    if (room) return [...(place ? [call, { icon: "box" as const, label: "Platform", onpick: () => add("part", 1) }] : []), off];
    if (place) return [call, { icon: "house" as const, label: "Look", onpick: () => (shaping = id) }, { icon: "way" as const, label: joining === id ? "Tap a place" : "Join", on: joining === id, onpick: () => (joining = joining === id ? undefined : id) }, off];
    if (kept.stairs.some((one) => one.id === id)) return [off];
    const thing = kept.scenery.find((one) => one.id === id);
    return thing ? [{ icon: "copy" as const, label: "One more", onpick: () => add(thing.kind, 1) }, off] : [];
  }
  const pickedName = $derived(kept.places.find((one) => one.id === picked)?.name ?? "What is picked");

  // Keeper. In these screens it understands a few sentences and asks no AI.
  type Change = { id: string; label: string; on: boolean; ids: string[]; go: (kept: Kept) => Kept };
  let draft = $state<{ asked: string; steps: Change[] }>();
  let asking = $state(false);
  let bar = $state(0);
  const numbers = ["no", "one", "two", "three", "four", "five", "six"];
  function understand(words: string): Change[] {
    const said = words.toLowerCase();
    const dress = Object.entries(themes).find(([id, one]) => said.includes(one.name.toLowerCase()) || said.includes(id) || (id === "country" && said.includes("village")));
    if (dress) return [{ id: "theme", label: `Look: ${dress[1].name}`, on: true, ids: [], go: (from) => ({ ...from, theme: dress[0] as ThemeId, own: {} }) }];
    if (kept.indoors && /floor|rooms?/.test(said)) {
      const number = said.match(/(\d+|one|two|three|four|five|six)\s+(?:\w+\s+)?rooms?/)?.[1];
      const count = Math.min(6, Math.max(1, number ? (numbers.indexOf(number) > 0 ? numbers.indexOf(number) : Number(number)) : 1));
      const steps: Change[] = [];
      let home = level!;
      let base = kept;
      if (/floor/.test(said) && !/this floor/.test(said)) {
        const made = newFloor(kept, /cellar|below/.test(said) ? "below" : "above");
        base = made.kept;
        home = made.id;
        steps.push({ id: "floor", label: `New floor: ${made.id}`, on: true, ids: [], go: () => made.kept });
      }
      const made = addRooms(base, home, count);
      const fresh = made.kept.rooms.filter((one) => made.ids.includes(one.id));
      const halls = fresh.filter((one) => !one.place);
      for (const room of fresh.filter((one) => one.place)) {
        const place = made.kept.places.find((one) => one.id === room.place)!;
        steps.push({ id: room.id, label: place.name, on: true, ids: [room.id, place.id, ...halls.map((one) => one.id)], go: (from) => (from.floors.some((one) => one.id === home) ? withDoors({ ...from, places: [...from.places, place], rooms: [...from.rooms, ...halls.filter((one) => !from.rooms.some((each) => each.id === one.id)), room] }) : from) });
      }
      return steps;
    }
    const kind = /wood|forest|trees/.test(said) ? "trees" : /lake|pond|water/.test(said) ? "water" : /hills?|mountain/.test(said) ? "hill" : undefined;
    if (!kind || kept.indoors) return [];
    const near = said.split(/ (?:around|behind|near|by|beside|at) /).at(-1)!;
    const where = kept.places.find((one) => near.includes(one.name.toLowerCase().replace(/^the /, "").split(" ").at(-1)!)) ?? kept.places[0]!;
    const { x, y } = map?.spotOf(where.id) ?? { x: 0, y: 0 };
    const spots = ([[-0.55, -0.35], [-0.2, -0.6], [0.25, -0.55], [0.6, -0.3], [-0.75, 0.05], [0.75, 0.1]] as const).map(([u, v]) => ({ id: crypto.randomUUID(), kind, x: x + u, y: y + v } as const));
    return [{ id: "wood", label: `${kind === "trees" ? "A wood" : kind === "water" ? "Water" : "Hills"} around ${nameOf(where.id)}`, on: true, ids: spots.map((one) => one.id), go: (from) => ({ ...from, scenery: [...from.scenery, ...spots] }) }];
  }
  function say(words: string) {
    asking = true;
    picked = undefined;
    setTimeout(() => {
      asking = false;
      const steps = understand(words);
      if (!steps.length) return void toast("In this sample Keeper only knows a few sentences. Try one of those shown.");
      draft = { asked: words, steps };
      const next = steps.reduce((from, one) => one.go(from), kept);
      if (next.floors.length > kept.floors.length) floor = next.floors.find((one) => !kept.floors.some((each) => each.id === one.id))!.id;
    }, 900);
  }
  const seen = $derived(draft ? draft.steps.filter((one) => one.on).reduce((from, one) => one.go(from), kept) : kept);
  const proposed = $derived(Object.fromEntries(draft?.steps.flatMap((one) => one.ids.map((id) => [id, "new" as const])) ?? []));
  function keepIt() {
    change(seen);
    draft = undefined;
    toast("It is on your map. Undo takes all of it back.");
  }
  const ideas = $derived(kept.indoors ? ["Add a floor with four rooms", "Add two rooms on this floor"] : ["Put a wood around the chapel", "Make it a desert", "Make it a modern city"]);
</script>

{#snippet painter()}
  <MapBrush bind:brush bind:moving things={sowable} {mixes} onkeep={() => {}} onforget={() => {}} theme={themeOf(kept.theme, kept.own)} used={[...new Set((kept.painted ?? []).flatMap((one) => (one.colour?.startsWith("#") ? [one.colour] : [])))].slice(0, 6)} onundo={before.length ? undo : undefined} ondone={() => (painting = moving = false)} />
{/snippet}

<div class="page">
  <header>
    <a href="#together" aria-label="Back to the story"><Icon name="back" size={20} /></a>
    <div class="title"><h1>{editing ? "Change the map" : kept.name}</h1><p>{#if editing}It saves by itself{:else}{#if kept.inside}In <button type="button" onclick={() => visit(kept.inside!)}>{all[kept.inside]!.name}</button>,{" "}{/if}{everyone ? "with everyone shown" : "as Mara knows it"}{/if}</p></div>
    {#if !editing}
      <div class="end">
        <IconButton icon="edit" label="Change the map" onclick={() => { list = "map"; open = undefined; editing = true; }} />
        <IconButton icon="more" label="Settings of the map" aria-haspopup="dialog" onclick={() => (settings = true)} />
      </div>
    {/if}
  </header>
  <div class="hold">
    {#key at}
      <StoryMap bind:this={map} {...seen} theme={themeOf(kept.theme === seen.theme ? kept.theme : seen.theme, seen.own)} {people} {look} {rich} src={painted} list={list === "list" && !editing} {editing} brush={painting && !moving ? brush : undefined} {proposed} bind:open bind:floor bind:picked
        onmove={(id, spot) => change(shift(id, spot))}
        onsize={(id, wide, deep) => change(withDoorsIn({ ...kept, rooms: kept.rooms.map((one) => (one.id === id ? { ...one, wide, deep } : one)) }))}
        onpaint={paint} onfloor={addFloor}
        onopen={(place) => visit(holds[place.id]!)} onmake={make}
        onflat={() => toast("This browser can’t show it in 3D, so it is drawn flat")}
        ongo={(place) => toast(`“I go to ${place.name.replace(/^The /, "the ")}.” is in the message box`)}
        onkeep={(place) => { change({ places: kept.places.map((one) => (one.id === place.id ? { ...one, loose: false } : one)) }); toast(`${place.name} is a place of this story now`); }}>
        {#snippet beside(id)}<MapActions name={pickedName} actions={actions(id)} />{/snippet}
      </StoryMap>
    {/key}
  </div>
  {#if draft}
    <div class="tools"><MapDraft asked={draft.asked} bind:steps={draft.steps} onkeep={keepIt} onundo={() => { draft = undefined; floor = undefined; }} onchange={() => { draft = undefined; floor = undefined; bar += 1; }} /></div>
  {:else if editing}
    <div class="tools">{#key bar}<MapBar offers={kept.indoors ? ["room", "part", "thing", "stairs", "floor"] : ["place", "shape", "thing", "colour", "rub"]} using={painting ? (brush.wipe ? "rub" : ({ things: "thing", ground: "shape", colour: "colour" } as const)[brush.hold]) : undefined} onuse={use} children={painting ? painter : undefined} onadd={add} onundo={before.length ? undo : undefined} ondone={() => { editing = false; picked = joining = undefined; }} onsay={say} {asking} {ideas} saying={bar > 0} />{/key}</div>
  {/if}
</div>

<Dialog title="The map" side bind:open={settings}>
  <div class="stack">
    <Segments label="How to look at it" options={[{ value: "map", label: "Map" }, { value: "list", label: "List" }]} bind:value={list} />
    <OptionCards label="How it is drawn" options={[
      { value: "drawn", label: "Drawn", about: "Flat, from above. Draws itself from the story." },
      { value: "solid", label: "3D", about: "The same map in plain shapes. Turn it with two fingers." },
      { value: "picture", label: "Painted", about: "On a picture from your picture AI, or your own." },
    ]} bind:value={() => look, lookAs} />
    {#if look === "solid"}<Switch label="More detail" hint="Roofs, windows and trunks. An older phone may prefer it off." bind:checked={rich} />{/if}
    {#if look === "picture"}
      <div><Button icon="picture" onclick={() => toast("The easel opens here. Only places that Mara knows are described.")}>Another picture</Button><p>The AI doesn’t know where your places are. Move them on the picture yourself.</p></div>
    {:else}<MapLook bind:theme={() => kept.theme, (theme) => change({ theme })} bind:own={() => kept.own ?? {}, (own?: OwnTheme) => change({ own })} />{/if}
    <Switch label="Show everyone" hint="Also people Mara has lost sight of. Only you see it: nobody in the story learns anything from it." bind:checked={everyone} />
    {#if everyone}<Notice look="warning">This can give away where somebody is hiding.</Notice>{/if}
    <Switch label="People walk around" hint="When the Ledger says where they are heading. It asks no AI." bind:checked={walks} />
  </div>
</Dialog>

<Things bind:open={choosing} ground={standing} inside={false} theme={themeOf(kept.theme, kept.own)} onthing={({ thing, form }) => typeof thing === "string" && add(kindOf(thing, form), 1, form)} onsign={() => toast("Your own signs come next")}
  made={[]} pictures={{}} onownsign={() => {}} onmake={() => toast("The sheet for your own things opens here")} onchange={() => {}}
  elsewhere={[]} onshow={() => {}} oncopy={() => {}} />

<Dialog title="What is it called?" open={!!naming} onclose={() => (naming = undefined)}>
  <TextField label="Name" bind:value={name} />
  {#snippet actions()}<Button onclick={() => (naming = undefined)}>Cancel</Button><Button look="main" disabled={!name.trim()} onclick={() => { change({ places: kept.places.map((one) => (one.id === naming ? { ...one, name: name.trim() } : one)) }); naming = undefined; }}>Call it that</Button>{/snippet}
</Dialog>
<Dialog title="What stands there?" open={!!shaping} onclose={() => (shaping = undefined)}>
  <Segments label="In 3D" options={[{ value: "house", label: "House" }, { value: "tower", label: "Tower" }, { value: "open", label: "Nothing" }]}
    bind:value={() => kept.places.find((one) => one.id === shaping)?.building ?? "open", (building) => change({ places: kept.places.map((one) => (one.id === shaping ? { ...one, building } : one)) })} />
  {#snippet actions()}<Button look="main" onclick={() => (shaping = undefined)}>Done</Button>{/snippet}
</Dialog>

<style>
  .page { position: relative; display: flex; flex-direction: column; height: 100%; }
  header { display: flex; align-items: center; gap: 4px 12px; min-height: 60px; padding: 6px 14px; }
  header a { display: grid; place-items: center; width: 44px; height: 44px; margin-left: -8px; color: var(--ink); }
  h1 { font-size: 27px; line-height: 1.1; }
  .title p { color: var(--mut); font-size: 14px; line-height: 1.2; }
  .end { display: flex; align-items: center; gap: 4px; margin-left: auto; }
  .hold { flex: 1; min-height: 0; }
  .tools { position: relative; z-index: 1; padding: 0 12px 12px; }
  .title button { position: relative; padding: 0; color: inherit; font: inherit; text-decoration: underline 1px; text-underline-offset: 3px; }
  .title button::after { position: absolute; inset: -14px -8px; content: ""; }
  .stack { display: grid; gap: 20px; }
  .stack div p { margin-top: 6px; color: var(--mut); font-size: 15px; }
  @media (max-width: 640px) { header { padding: 4px 10px; } .tools { padding: 0; } }
</style>
