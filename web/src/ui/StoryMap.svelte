<script lang="ts">
  import { onMount, type Snippet, tick, untrack } from "svelte";
  import { prefersReducedMotion } from "svelte/motion";
  import { SvelteMap } from "svelte/reactivity";
  import Button from "./Button.svelte";
  import { type Camera, rise, toGround, toScreen, under } from "./camera";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  import Lift from "./Lift.svelte";
  import { bridges, cover, type Disc, gaps, spaced, sparse } from "./land";
  import { type Brush, type Floor, heightAt, inside, layOut, type Kind, type MapPerson, type MapPlace, middleOf, outlines, type Painted, type Pin, reshape, type Room, type Scenery, type Spot, type Stairs, type Step, walled, type Way, whereabouts } from "./map";
  import MapThing from "./MapThing.svelte";
  import { colourOf, type MapTheme, paintOf, styleOf, themes } from "./map-themes";
  import { type Box, withoutRoom } from "./names";
  import { pacer } from "./pace";
  import Portrait from "./Portrait.svelte";
  import Rooms from "./Rooms.svelte";
  import type { Solid } from "./solid";
  import { bendOf, between, lengthOf, lineOf as wayLine, onPath, onTheWay, route } from "./walk";

  type Props = {
    /** Only what the persona knows, in the order they came to know it. */
    places: readonly MapPlace[];
    ways: readonly Way[];
    people: readonly MapPerson[];
    /** Trees, hills and water that the person put there. */
    scenery?: readonly Scenery[];
    /** Signs that the person stuck on it for themselves. */
    pins?: readonly Pin[];
    /** Ground and colour that somebody painted. */
    painted?: readonly Painted[];
    /** Where the person put a mark themselves. */
    moved?: Readonly<Record<string, Spot>>;
    /** A building, with rooms in place of land. */
    indoors?: boolean;
    /** From the lowest to the highest, and only those that the persona knows of. */
    floors?: readonly Floor[];
    /** Of every floor: rooms, and any other ground with an outline. The first lies lowest. */
    rooms?: readonly Room[];
    stairs?: readonly Stairs[];
    /** The floor that is looked at. Leave out to begin where the persona is. */
    floor?: string;
    /** Drawn from above, in three dimensions, or on a picture. All three hold the same map. */
    look?: "drawn" | "solid" | "picture";
    /** The picture under the marks. Its address is made from the decrypted bytes. */
    src?: string;
    /** As a list instead, with the same things in it. */
    list?: boolean;
    /** A map from the library, on which nobody plays. It does not say who was where. */
    unplayed?: boolean;
    /** Only a look at where the persona is, with nothing to press. Say in words beside it what it shows. */
    peek?: boolean;
    /** Its colours, and what trees and buildings look like. */
    theme?: MapTheme;
    /** Three dimensions with roofs, trunks and windows, in place of plain shapes. */
    rich?: boolean;
    /** The map is being changed: a tap picks something, and one finger moves what is picked. */
    editing?: boolean;
    picked?: string;
    /** What stands beside whatever is picked: at most four buttons. */
    beside?: Snippet<[string]>;
    /** One finger paints this on the ground. */
    brush?: Brush;
    /** `begins` with each new stroke, so that one step back takes away all of it. */
    onpaint?: (spot: Spot, begins: boolean) => void;
    /** The finger is lifted, and a stroke is whole. `dropped` if it was only the first of two fingers. */
    onpainted?: (dropped?: boolean) => void;
    onmove?: (id: string, spot: Spot) => void;
    onsize?: (id: string, wide: number, deep: number) => void;
    onfloor?: (where: "above" | "below") => void;
    /** What the assistant would change. Nothing of it is saved. */
    proposed?: Readonly<Record<string, "new" | "moved" | "gone">>;
    /** Goes into the map that a place has. */
    onopen?: (place: MapPlace) => void;
    /** Begins one for a place that has none. */
    onmake?: (place: MapPlace) => void;
    /** The place that is unfolded. */
    open?: string;
    /** Puts words in the message box. Leave out where nobody is playing. */
    ongo?: (place: MapPlace) => void;
    /** Makes a loose place a piece of the story. */
    onkeep?: (place: MapPlace) => void;
    /** Opens what is written about a place. */
    onwrite?: (place: MapPlace) => void;
    /** By person, the name of their usual place. In the list only. */
    homes?: Readonly<Record<string, string>>;
    /** Chooses the usual place of somebody. */
    onhome?: (person: MapPerson) => void;
    /** Three dimensions were asked for, and this browser has none. The drawn map shows instead. */
    onflat?: () => void;
    /** Roofs, trunks and windows are too much for this device. Take `rich` away. */
    onslow?: () => void;
  };

  let {
    places, ways, people, scenery = [], pins = [], painted = [], moved = {}, look = "drawn", theme: paint = themes.plain, rich = false, src, list = false, peek = false, unplayed = false,
    indoors = false, floors = [], rooms = [], stairs = [], floor = $bindable(),
    editing = false, picked = $bindable(), beside, brush, onpaint, onpainted, onmove, onsize, onfloor, proposed = {}, onopen, onmake,
    open = $bindable(), ongo, onkeep, onwrite, homes = {}, onhome, onflat, onslow,
  }: Props = $props();

  /** Pixels for one step. Marks keep their size, only the room between them grows. */
  const least = $derived(indoors ? 40 : 58);
  const most = 270;
  const edge = 74;
  /** How far the edge of the map fades out. */
  const shade = 36;
  /** How many steps wide a picture is. */
  const span = 7;
  /** Steps that somebody walks in a second. */
  const pace = 0.3;
  const id = $props.id();

  let view = $state<HTMLElement>();
  let canvas = $state<HTMLCanvasElement>();
  let width = $state(0);
  let height = $state(0);
  let scale = $state(120);
  let turn = $state(0);
  let middle = $state.raw<Spot>({ x: 0, y: 0 });
  let tall = $state(0.62);
  let flatOnly = $state(false);
  /** A mark under the finger, before it is let go. */
  let held = $state.raw<{ id: string; spot: Spot; corner?: boolean }>();
  /** Put into view once for each of the two ways to look at it. */
  let seenOnce: "solid" | "flat" | undefined;
  /** Whether the page has been shown once. Many things come only after that, or a slow phone shows nothing for a second. */
  let settled = $state(false);
  onMount(() => {
    let after: ReturnType<typeof setTimeout>;
    const frame = requestAnimationFrame(() => (after = setTimeout(() => (settled = true))));
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(after);
    };
  });

  const solid = $derived(look === "solid" && !flatOnly);
  const picture = $derived(look === "picture" ? src : undefined);
  const camera = $derived<Camera>({ middle, scale, turn, width, height });
  // The drawing under the marks is made for a point close to the middle, and slides from there. Making it again for every
  // small movement of a finger is too much for an older phone.
  const slide = 150;
  const fromX = $derived((Math.round((middle.x * scale) / slide) * slide) / scale);
  const fromY = $derived((Math.round((middle.y * scale) / slide) * slide) / scale);
  const drawn = (spot: Spot): Spot => ({ x: (spot.x - fromX) * scale + width / 2, y: (spot.y - fromY) * scale + height / 2 });
  /** Those in sight, the nearest last. Far out, only some of what brushes laid. */
  const visible = $derived.by(() => {
    if (solid || (!settled && things.length > 200)) return [];
    const beyond = 60 + slide / 2;
    const seen = things.filter((one) => { const { x, y } = drawn(one); return x > -beyond && x < width + beyond && y > -beyond && y < height + beyond; });
    const laid = seen.filter((one) => one.sown).length;
    const every = Math.ceil(laid / 260);
    return seen.filter((one, index) => !one.sown || index % every === 0).sort((a, b) => a.y - b.y);
  });
  /** Those that bring a piece of land with them. One of several that stand close together is enough. */
  const grounded = $derived.by(() => {
    const taken = new Set<string>();
    return visible.flatMap((one) => {
      const near = `${Math.round(one.x / 0.35)} ${Math.round(one.y / 0.35)}`;
      if (one.kind === "exit" || (one.sown && taken.has(near))) return [];
      taken.add(near);
      const { x, y } = drawn(one);
      return [`M${x} ${y}h.1`];
    }).join("");
  });
  /** Of a large map only the places in sight and close to it, or an older phone could not move it. The list has them all. */
  const marks = $derived.by(() => {
    if (around.length <= 60) return around;
    const beyond = 160;
    return around.filter((one) => {
      const { x, y } = px(spots.get(one.id)!);
      return one.id === open || one.id === picked || one.id === held?.id || (x > -beyond && x < width + beyond && y > -beyond && y < height + beyond);
    });
  });
  const self = $derived(people.find((one) => one.self));
  const known = $derived(rooms.map((one): Room => {
    if (!held || (held.id !== one.id && held.id !== one.place)) return one;
    if (held.corner) return reshape(one, { x: one.x, y: one.y, wide: Math.max(0.4, held.spot.x - one.x), deep: Math.max(0.3, held.spot.y - one.y) });
    return reshape(one, { x: held.spot.x - one.wide / 2, y: held.spot.y - one.deep / 2, wide: one.wide, deep: one.deep });
  }));
  const spots = $derived.by(() => {
    const all = layOut(places.map((one) => one.id), ways, held && !held.corner ? { ...moved, [held.id]: held.spot } : moved);
    // A place that is a room stands in the middle of it.
    for (const one of known) if (one.place && all.has(one.place)) all.set(one.place, middleOf(one));
    return all;
  });
  const lowest = $derived(floors[0]?.id);
  const floorOf = (place: string) => byId(place)?.floor ?? lowest;
  const level = $derived(floors.some((one) => one.id === floor) ? floor : ((self && floorOf(self.place)) ?? lowest));
  const onLevel = (one: { floor?: string }) => (one.floor ?? lowest) === level;
  const lit = $derived(!!self && floorOf(self.place) === level);
  const around = $derived(places.filter(onLevel));
  const here = $derived(known.filter(onLevel));
  const neighbour = (by: number) => {
    const other = floors[floors.findIndex((one) => one.id === level) + by]?.id;
    return other ? known.filter((one) => (one.floor ?? lowest) === other) : [];
  };
  const steps = $derived(stairs.map((one) => (held?.id === one.id ? { ...one, ...held.spot } : one)).filter((one) => level && one.floors.includes(level)));
  /** Where stairs lead: up if they go there, otherwise down. */
  const leads = (one: Stairs) => {
    const index = floors.findIndex((each) => each.id === level);
    const others = floors.filter((each) => one.floors.includes(each.id) && each.id !== level);
    const up = others.find((each) => floors.indexOf(each) > index);
    return { up: !!up, to: up ?? others.at(-1) };
  };
  /** The name of a room stands at its upper edge, below a stage, so that people have the middle. */
  const labelAt = (room: Room): Spot => {
    const middle = middleOf(room);
    if (solid || room.deep * scale < 130) return middle;
    const under = here.filter((one) => one.high !== undefined && inside(room, middleOf(one)) && one.y < room.y + 0.2).map((one) => one.y + one.deep);
    return { x: middle.x, y: Math.min(middle.y, Math.max(room.y, ...under) + 24 / scale) };
  };
  const high = (spot: Spot) => (solid && indoors ? Math.max(0, heightAt(here, spot)) * rise : 0);
  const things = $derived((held ? scenery.map((one) => (one.id === held!.id ? { ...one, ...held!.spot } : one)) : scenery).filter(onLevel));
  const stuck = $derived((held ? pins.map((one) => (one.id === held!.id ? { ...one, ...held!.spot } : one)) : pins).filter(onLevel));
  const shown = $derived(editing ? undefined : places.find((one) => one.id === open));
  const lost = $derived(people.filter((one) => one.somewhere));
  /** For the list: those who are at no place of this map and on the way to none. */
  const away = $derived([...lost, ...people.filter((one) => one.heading && !spots.has(one.heading.to))]);
  const byId = (place: string) => places.find((one) => one.id === place);
  const next = (place: string) => [...new Set(ways.flatMap(([a, b]) => (a === place ? [b] : b === place ? [a] : [])))].flatMap((one) => byId(one) ?? []);
  const px = (spot: Spot, high = 0): Spot =>
    solid ? toScreen(camera, spot, high) : { x: (spot.x - middle.x) * scale + width / 2, y: (spot.y - middle.y) * scale + height / 2 };
  const ground = (at: Spot): Spot => (solid ? toGround(camera, at) : { x: (at.x - width / 2) / scale + middle.x, y: (at.y - height / 2) / scale + middle.y });
  const corners = (parts: readonly Room[]): Spot[] => parts.flatMap((one) => [one, { x: one.x + one.wide, y: one.y + one.deep }]);
  const reach = (all: readonly Spot[]) => {
    const xs = all.map(({ x }) => x);
    const ys = all.map(({ y }) => y);
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  };
  const box = $derived.by(() => {
    const all: Spot[] = [...spots.values(), ...(picture ? [] : scenery), ...corners(rooms)];
    if (picture) all.push({ x: -span / 2, y: (-span * tall) / 2 }, { x: span / 2, y: (span * tall) / 2 });
    return reach(all.length ? all : [{ x: 0, y: 0 }]);
  });
  // Laid out for looking at it, these stay the same while the map moves.
  const walledIn = (place: string) => here.some((one) => one.place === place);
  const legs = $derived(ways.flatMap(([a, b]) => {
    const [from, to] = [spots.get(a), spots.get(b)];
    // A line that the map gives, unless one of its ends is under the finger.
    const line = held?.id === a || held?.id === b ? undefined : wayLine(a, b, ways);
    return from && to && !(walledIn(a) && walledIn(b)) && around.some((one) => one.id === a) && around.some((one) => one.id === b) ? [{ from, to, bend: bendOf(a, b), line }] : [];
  }));
  const roads = $derived(legs.map(({ from, to, bend, line }) => {
    if (line) return lineOf(line);
    const [p, q] = [drawn(from), drawn(to)];
    return `M${p.x} ${p.y}Q${(p.x + q.x) / 2 + (q.y - p.y) * bend} ${(p.y + q.y) / 2 - (q.x - p.x) * bend} ${q.x} ${q.y}`;
  }));
  const lineOf = (line: readonly Spot[]) => line.map((spot, index) => { const { x, y } = drawn(spot); return `${index ? "L" : "M"}${x} ${y}`; }).join("") + (line.length === 1 ? "h.1" : "");
  const land = $derived([...spots.values()].map((spot) => drawn(spot)));

  /** Names of woods, waters and other ground, where they are large enough and nothing else is written there. */
  const written = $derived.by(() => {
    if (picture) return [];
    const taken: Spot[] = around.map((one) => spots.get(one.id)!);
    const isFree = (at: Spot) => taken.every((one) => Math.abs(one.x - at.x) * scale > 100 || Math.abs(one.y - at.y) * scale > 30);
    const named = here.filter((one) => one.name && one.ground && one.ground !== "colour" && !one.place);
    // A river has more than one spot for its name, so it comes last.
    return named.sort((a, b) => Number(a.line !== undefined) - Number(b.line !== undefined)).flatMap((one) => {
      const line = one.line === undefined ? undefined : outlines(one)[0];
      if ((line ? lengthOf(line) : one.wide) * scale < 90) return [];
      const at = (line ? [0.5, 0.3, 0.7, 0.15, 0.85].flatMap((part) => onPath(line, part) ?? []) : [middleOf(one)]).find(isFree);
      if (!at) return [];
      taken.push(at);
      return [{ id: one.id, name: one.name!, at, high: high(middleOf(one)) }];
    });
  });
  /** How large each name is, as the browser wrote it. */
  const sizes = new SvelteMap<string, { wide: number; high: number }>();
  function size(place: string, by: { wide?: number; high?: number }) {
    const was = sizes.get(place) ?? { wide: 0, high: 0 };
    sizes.set(place, { ...was, ...by });
  }
  /** How far above the ground a name floats in three dimensions. */
  const above = (place: MapPlace, spot: Spot, low: Spot) =>
    solid ? low.y - px(spot, indoors ? high(spot) + 0.3 : !place.building || place.building === "open" ? 0.5 : place.building === "tower" ? 0.86 : 0.5).y : 0;
  /** Those whose names would lie on that of another. Closer up there is room for them. */
  const unnamed = $derived.by(() => {
    const own = spots.get(self?.place ?? "") ?? { x: 0, y: 0 };
    const rank = (one: MapPlace) => {
      const { x, y } = spots.get(one.id)!;
      const first = [one.id === self?.place, [open, picked, held?.id].includes(one.id), at(one.id).length, proposed[one.id], one.been !== undefined].findIndex(Boolean);
      return (first < 0 ? 9 : first) * 1e6 + Math.hypot(x - own.x, y - own.y);
    };
    const all = around.filter((one) => sizes.has(one.id)).map((one) => ({ one, rank: rank(one) }));
    return withoutRoom(all.sort((a, b) => a.rank - b.rank).map(({ one }) => {
      const room = here.find((each) => each.place === one.id);
      const spot = spots.get(one.id)!;
      const mark = room ? labelAt(room) : spot;
      // Moving a flat map changes nothing about it.
      const low = solid ? px(mark, high(spot)) : { x: mark.x * scale, y: mark.y * scale };
      const { wide, high: tall } = sizes.get(one.id)!;
      const crowd = Math.min(at(one.id).length, 4);
      const around = (wide: number, top: number, high: number): Box => ({ left: low.x - wide / 2, right: low.x + wide / 2, top: low.y + top, bottom: low.y + top + high });
      const top = solid ? -above(one, spot, low) - tall - (crowd ? 13 : 0) : indoors ? -12 : one.src ? 26 : 21;
      return {
        id: one.id,
        name: around(wide, top, tall),
        rest: [
          ...(solid || indoors ? [] : [one.src ? around(64, -25, 48) : around(36, -18, 36)]),
          ...(crowd ? [solid ? around(crowd * 33, -36, 44) : around(crowd * 23 + 7, top + tall + 3, 32)] : []),
        ],
      };
    }));
  });
  const bridged = $derived(indoors || picture ? [] : bridges(spots, ways));
  /** What lies between all of it, laid out once like the ways. */
  const filled = $derived.by(() => {
    if (solid || indoors || picture) return [];
    const discs: Disc[] = [
      ...[...spots.values()].map((spot) => ({ ...spot, wide: 0.56 })),
      ...[...things.filter((one) => !one.sown && one.kind !== "exit"), ...sparse(things.filter((one) => one.sown))].map(({ x, y }) => ({ x, y, wide: 0.42 })),
      ...bridged,
      ...legs.flatMap(({ from, to, bend, line }) => (line ? spaced(line, 0.25) : Array.from({ length: 13 }, (_, index) => between(from, to, bend, index / 12))).map(({ x, y }) => ({ x, y, wide: 0.31 }))),
      ...here.filter((one) => one.ground && one.ground !== "colour").flatMap((one) => cover(one).map(([spot, wide]) => ({ ...spot, wide }))),
      ...painted.filter((one) => one.ground).flatMap((one) => spaced(one.line, 0.25).map(({ x, y }) => ({ x, y, wide: one.wide / 2 + 0.08 }))),
    ];
    return gaps(discs);
  });

  // Walking. The engine says how far somebody is, and here they glide on to it.
  type Gait = { from: string; to: string; done: number; path?: readonly Step[] };
  const gaits = new SvelteMap<string, Gait>();
  let walking = 0;
  let last = 0;
  const strides = $derived(people.flatMap((one) => {
    const gait = gaits.get(one.id);
    const at: (Step & { left: boolean }) | undefined = gait && (gait.path ? onPath(gait.path, gait.done) : onTheWay(gait.from, gait.to, gait.done, spots, ways));
    return gait && at ? [{ one, gait, at }] : [];
  }));
  const walks = $derived(new Set(strides.map(({ one }) => one.id)));
  const passing = $derived(strides.filter(({ at }) => !floors.length || at.floor === undefined || at.floor === level));
  const crowds = $derived.by(() => {
    const count: Record<string, number> = {};
    for (const one of people) {
      const on = strides.find((each) => each.one === one)?.at.floor ?? (one.somewhere ? undefined : floorOf(one.place));
      if (on) count[on] = (count[on] ?? 0) + 1;
    }
    return count;
  });
  const at = (place: string) => people.filter((one) => one.place === place && !walks.has(one.id));
  const coming = (place: string) => strides.filter(({ gait }) => gait.to === place).map(({ one }) => one);
  const target = (one: MapPerson, gait: Gait) => (one.heading?.to === gait.to && one.place === gait.from ? one.heading.done : one.place === gait.to ? 1 : undefined);
  function stride(now: number) {
    walking = 0;
    const passed = Math.min(0.1, (now - last) / 1000);
    last = now;
    let more = false;
    for (const one of people) {
      const gait = gaits.get(one.id);
      if (!gait) continue;
      const to = target(one, gait);
      // Met somewhere else, or the story took it back.
      if (to === undefined) {
        gaits.delete(one.id);
        continue;
      }
      const long = lengthOf(gait.path ?? route(gait.from, gait.to, ways).flatMap((place, index, all) => (index && wayLine(all[index - 1]!, place, ways)) || (spots.get(place) ?? []))) || 1;
      const step = (passed * pace) / long;
      const done = prefersReducedMotion.current || to < gait.done ? to : Math.min(to, gait.done + step);
      if (done >= 1) gaits.delete(one.id);
      else {
        if (done !== gait.done) gaits.set(one.id, { ...gait, done });
        more ||= done < to;
      }
    }
    if (more) walk();
  }
  function walk() {
    if (!walking) walking = requestAnimationFrame(stride);
  }
  $effect(() => {
    void spots;
    for (const { id, place, heading } of people) {
      untrack(() => {
        const gait = gaits.get(id);
        if (heading && (gait?.from !== place || gait.to !== heading.to)) gaits.set(id, { from: place, to: heading.to, done: seenOnce ? 0 : heading.done, path: heading.path });
      });
    }
    untrack(() => {
      if (!gaits.size) return;
      last = performance.now();
      walk();
    });
  });
  onMount(() => () => cancelAnimationFrame(walking));

  // Three dimensions. Drawn again only when something about it changes.
  let model = $state.raw<Solid>();
  let again = $state(0);
  const isSlow = pacer();
  /** Without the outlines of the floor below. */
  let bare = $state(false);
  let dark = $state(false);
  let probe = $state<HTMLElement>();
  const seeTheme = () => probe && (dark = getComputedStyle(probe).getPropertyValue("--dark").trim() === "1");
  onMount(() => {
    seeTheme();
    const watch = new MutationObserver(seeTheme);
    watch.observe(document.documentElement, { attributes: true });
    const query = matchMedia("(prefers-color-scheme: dark)");
    query.addEventListener("change", seeTheme);
    return () => {
      watch.disconnect();
      query.removeEventListener("change", seeTheme);
    };
  });
  $effect(() => {
    if (!canvas) return;
    const on = canvas;
    let made: Solid | undefined;
    let isGone = false;
    const flat = () => {
      if (isGone) return;
      flatOnly = true;
      onflat?.();
    };
    // Most people never see it, so it only comes when it is wanted.
    import("./solid").then(({ solidOn }) => {
      if (isGone) return;
      made = solidOn(on, () => (again += 1));
      if (made) model = made;
      else flat();
    }, flat);
    return () => {
      isGone = true;
      model = undefined;
      made?.free();
    };
  });
  $effect(() => {
    model?.build(
      {
        places: places.map((one) => ({ ...spots.get(one.id)!, id: one.id, building: one.building ?? "open", loose: one.loose })),
        ways: legs.map(({ from, to, bend, line }) => {
          const count = Math.max(2, Math.round((line ? lengthOf(line) : Math.hypot(from.x - to.x, from.y - to.y)) / 0.13));
          if (line) return Array.from({ length: count - 1 }, (_, index) => onPath(line, (index + 1) / count)!);
          return Array.from({ length: count - 1 }, (_, index) => between(from, to, bend, (index + 1) / count));
        }),
        bridged,
        scenery: things,
        painted,
        rich,
        theme: paint,
        proposed,
        rooms: here,
        stairs: steps.map((one) => ({ ...one, up: leads(one).up })),
        below: bare ? [] : neighbour(-1),
      },
      dark,
    );
  });
  $effect(() => {
    void [things, spots, legs, dark, places, here, steps, rich, proposed, paint, painted, again];
    const now = camera;
    const lamp = self && lit ? spots.get(self.place) : undefined;
    if (!model || !width || !height) return;
    const frame = requestAnimationFrame((time) => {
      model?.draw(now, lamp);
      if (!isSlow(time)) return;
      // What costs least to miss goes first.
      if (!bare && neighbour(-1).length) bare = true;
      else if (rich) onslow?.();
    });
    return () => cancelAnimationFrame(frame);
  });

  /** Everything in view, if it can still be read. Otherwise the persona's own place in the middle. */
  function fit() {
    frame();
    fitted = { middle, scale, turn };
  }
  /** The same, on the persona's own floor. */
  function home() {
    if (self && floors.length) floor = floorOf(self.place);
    fit();
  }
  /** As the map stood when it was last put into view. While it still does, there is no way back to offer. */
  let fitted = $state.raw<{ middle: Spot; scale: number; turn: number }>();
  const strayed = $derived(!!fitted && (fitted.scale !== scale || fitted.turn !== turn || Math.hypot(fitted.middle.x - middle.x, fitted.middle.y - middle.y) * scale > 40));
  function frame() {
    if (!width || !height) return;
    turn = 0;
    if (indoors && peek) {
      // Nothing but the map is in it, so it is as large as it can be, and never too small to read.
      const { left, right, top, bottom } = here.length ? reach(corners(here)) : box;
      scale = clamp(Math.min((width - 26) / Math.max(1, right - left), (height - 26) / Math.max(1, bottom - top)), 100, 190);
      const own = spots.get(self?.place ?? "") ?? { x: (left + right) / 2, y: (top + bottom) / 2 };
      middle = { x: within(own.x, left, right, (width - 26) / 2 / scale), y: within(own.y, top, bottom, (height - 26) / 2 / scale) };
      return;
    }
    if (indoors) {
      // In three dimensions the outline of the floor below may run out of sight, this floor may not.
      const { left, right, top, bottom } = solid && here.length ? reach(corners(here)) : box;
      const [across, along] = [Math.max(1, right - left), Math.max(1, (bottom - top) * (solid ? 0.86 : 1))];
      const beyond = width < 640 ? 26 : 80;
      scale = clamp(Math.min((width - beyond) / across, (height - 150) / along), least, 190);
      middle = { x: (left + right) / 2, y: (top + bottom) / 2 };
      // What is in front is drawn wider than what is behind.
      if (solid) scale *= Math.min(1, (width / 2 - beyond / 2) / (px({ x: right, y: bottom }).x - width / 2));
      return;
    }
    if (peek) {
      scale = 108;
      return goTo(self?.place ?? places[0]?.id);
    }
    // A single place is the middle. What lies on one side of it gets as much room on the other.
    const single = spots.size === 1 && !picture ? [...spots.values()][0] : undefined;
    const about = single ?? { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
    const wide = Math.max(0.01, 2 * Math.max(about.x - box.left, box.right - about.x));
    const high = Math.max(0.01, 2 * Math.max(about.y - box.top, box.bottom - about.y) * (solid ? 0.8 : 1));
    // In three dimensions the land around each place has a size, and is cut off nowhere.
    const all = solid ? Math.min((width - 32) / (wide + 1.2), (height - 150) / (high + 1)) : Math.min((width - edge * 2) / wide, (height - edge * 2) / high);
    // Closer on a phone, where the marks would stand on each other.
    const close = Math.min(width < 640 ? 96 : 92, Math.max(all, apart()));
    // A little further away, if that brings the roofs into sight as well.
    const marks = reach([...spots.values()]);
    const roofs = picture ? [] : tops();
    const roofed = (height - edge - shade) / (marks.bottom - Math.min(marks.top, ...roofs.map(({ y }) => y))) / (solid ? 0.8 : 1);
    const enough = roofed > close * 0.85 ? Math.min(close, roofed) : close;
    scale = Math.max(Math.min(all, 180), enough);
    middle = about;
    if (all < enough) {
      // Ground and trees may run out of sight, if that brings every place into it. As little of them as that takes.
      // A roof needs room only above it. One that stands low asks for none below the last mark.
      const { bottom } = marks;
      const { left, right, top } = reach([...spots.values(), ...roofs.map(({ x, y }) => ({ x, y: y + (edge - shade) / enough }))]);
      const [across, along] = [(width / 2 - edge * 0.8) / enough, (height / 2 - edge) / enough / (solid ? 0.8 : 1)];
      const own = spots.get(self?.place ?? places[0]?.id ?? "") ?? middle;
      // A long name at the edge needs a little more than its mark.
      const sideways = right - left <= across * 2 ? across : across - 0.3;
      middle = { x: within(own.x, left, right, sideways, middle.x), y: within(own.y, top, bottom, along, middle.y) };
    }
    keep();
  }
  /** The middle of a view so large, with no empty land on one side while places are out of sight on the other. */
  const within = (own: number, low: number, high: number, half: number, whole = (low + high) / 2) =>
    high - low <= half * 2 ? clamp(whole, high - half, low + half) : clamp(own, low + half, high - half);
  /** The upper edges of what stands at a place. */
  function tops(): Spot[] {
    const all = [...spots.values()];
    const built = scenery.filter((one) => !one.sown && one.kind !== "trees" && one.kind !== "hill" && one.kind !== "water");
    const near = built.filter((one) => all.some((spot) => Math.hypot(spot.x - one.x, spot.y - one.y) < 1));
    return near.map((one) => ({ x: one.x, y: one.y - 0.4 * (one.size ?? 1) }));
  }
  /** The scale from which on no mark of a small map covers another. */
  function apart() {
    const all = [...spots.values()];
    if (all.length > 40) return Infinity;
    let from = least;
    for (const [index, a] of all.entries()) for (const b of all.slice(index + 1)) from = Math.max(from, Math.min(116 / Math.abs(a.x - b.x), 64 / (Math.abs(a.y - b.y) * (solid ? 0.8 : 1))));
    return from;
  }
  function goTo(place?: string) {
    const spot = place && spots.get(place);
    if (spot) middle = spot;
  }
  const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
  /** Never so far away that nothing is left to see. */
  function keep() {
    middle = { x: clamp(middle.x, box.left - 0.5, box.right + 0.5), y: clamp(middle.y, box.top - 0.5, box.bottom + 0.5) };
  }
  /** Bigger or turned, with the same ground under the finger. */
  function change(by: number, angle = 0, around: Spot = { x: width / 2, y: height / 2 }) {
    steered = true;
    const was = ground(around);
    scale = clamp(scale * by, least, most);
    turn += angle;
    const now = ground(around);
    middle = { x: middle.x + was.x - now.x, y: middle.y + was.y - now.y };
    keep();
  }

  $effect(() => {
    if (!width || !height || seenOnce === (solid ? "solid" : "flat") || !places.length) return;
    seenOnce = solid ? "solid" : "flat";
    untrack(fit);
  });
  // Another floor may lie elsewhere. Whoever moved the map keeps it as it is.
  $effect(() => {
    void level;
    untrack(() => {
      if (solid && indoors && seenOnce && !strayed && !editing) fit();
    });
  });
  // A map that was drawn anew comes into view whole, also once the draft no longer takes
  // room from it. Whoever moved it since keeps it as it is.
  const redrawn = $derived(places.filter(({ id }) => proposed[id]).length > 2);
  let whole = false;
  $effect(() => {
    void [width, height];
    if (redrawn) whole = true;
    if (whole) untrack(() => seenOnce && !shown && !strayed && fit());
  });
  /** How the map stood before a note opened, and where the note then left it. */
  let before: { middle: Spot; scale: number; turn: number; height: number; left: Spot } | undefined;
  /** The height that the map had then, and gets again a moment after the note closes. */
  let awaited: number | undefined;
  // The note takes room from the map: what it is about stays in sight. Afterwards the map
  // is back where it was, unless somebody moved it in the meantime.
  $effect(() => {
    void [width, height];
    const place = shown?.id;
    untrack(() => {
      if (place) {
        const was = before ?? { middle, scale, turn, height };
        if (floors.length) floor = floorOf(place);
        show(spots.get(place));
        before = { ...was, left: middle };
      } else if (before) {
        const was = before;
        before = undefined;
        if (was.left !== middle || was.scale !== scale || was.turn !== turn) return;
        middle = was.middle;
        if (was.height !== height) awaited = was.height;
      }
    });
  });
  // What Keeper puts on the map comes into sight, with a draft and with each line of it that is
  // ticked. It stays there once it is kept. A map that is all new is in view whole as it is.
  const news = $derived.by(() => {
    const is = (mark: string) => (one: { id: string }) => proposed[one.id] === mark;
    const marks = ["new", "moved", "gone"].find((mark) => Object.values(proposed).includes(mark as "new"));
    if (!marks || (redrawn && places.every(is("new")))) return [];
    const each = [
      ...around.filter(is(marks)).map(({ id }) => ({ id, spots: [spots.get(id)!] })),
      ...[...things, ...stuck].filter((one) => is(marks)(one) && !("sown" in one && one.sown)).map((one) => ({ id: one.id, spots: [one] })),
      ...here.filter((one) => is(marks)(one) && !one.place && walled(one)).map((one) => ({ id: one.id, spots: [middleOf(one)] })),
    ];
    // Of a wood or a river some is enough.
    const woods = new Map<string, Spot[]>();
    for (const one of things.filter((one) => one.sown && is(marks)(one))) {
      const wood = one.id.slice(0, one.id.lastIndexOf(":"));
      const laid = woods.get(wood);
      if (laid) laid.push(one);
      else woods.set(wood, [one]);
    }
    const large = [
      ...here.filter((one) => is(marks)(one) && one.ground).map((one) => ({ id: one.id, spots: outlines(one).flatMap((edge) => spaced(edge, 0.25)) })),
      ...[...woods].map(([id, spots]) => ({ id, spots })),
    ];
    return [...each, ...large];
  });
  let noted: ReadonlySet<string> = new Set();
  /** Whoever moves the map meanwhile keeps it as it is. */
  let steered = false;
  $effect(() => {
    void [width, height, level];
    const now = new Set(news.map(({ id }) => id));
    untrack(() => {
      if (![...now].every((id) => noted.has(id))) steered = false;
      noted = now;
      if (now.size && seenOnce && !steered) reveal();
    });
  });
  /** Moves the map no further than it takes, and goes no further away than it takes. */
  function reveal() {
    const low = height - 110;
    const isSeen = (spot: Spot) => { const { x, y } = px(spot); return x >= edge && x <= width - edge && y >= edge && y <= low; };
    const far = (spot: Spot) => Math.hypot(spot.x - middle.x, spot.y - middle.y);
    const near = (all: readonly Spot[]) => all.reduce((one, other) => (far(other) < far(one) ? other : one));
    const wanted = news.flatMap(({ spots }) => (spots.length && !spots.some(isSeen) ? [near(spots)] : [])).sort((a, b) => far(a) - far(b));
    if (!wanted.length) return;
    // Those that are in sight stay there, if there is room for all.
    const all = [...news.flatMap(({ spots }) => spots.find(isSeen) ?? []), ...wanted];
    const room = (some: readonly Spot[]) => {
      const { left, right, top, bottom } = reach(some.map((spot) => px(spot)));
      return Math.min((width - edge * 2) / Math.max(1, right - left), (low - edge) / Math.max(1, bottom - top));
    };
    while (all.length > 1 && scale * room(all) < least) all.pop();
    scale = Math.max(least, scale * Math.min(1, room(all)));
    const { left, right, top, bottom } = reach(all.map((spot) => px(spot)));
    const by = (from: number, to: number, last: number) => (from < edge ? edge - from : to > last ? last - to : 0);
    const [was, to] = [ground({ x: left, y: top }), ground({ x: left + by(left, right, width - edge), y: top + by(top, bottom, low) })];
    middle = { x: middle.x + was.x - to.x, y: middle.y + was.y - to.y };
    keep();
  }
  /** Moves the map no further than it takes, so that what is around it stays in sight too. */
  function show(spot?: Spot) {
    if (!spot || !width) return;
    const now = px(spot);
    const inSight = (at: number, last: number, size: number) =>
      at < 0 || at > size ? size / 2 : Math.max(edge, Math.min(at, last));
    const x = inSight(now.x, width - edge, width);
    // Nor may its name lie under the buttons in the lower corner.
    const y = inSight(now.y, height - (x > width - 190 ? 110 : edge), height);
    if (x === now.x && y === now.y) return;
    const [was, to] = [ground(now), ground({ x, y })];
    middle = { x: middle.x + was.x - to.x, y: middle.y + was.y - to.y };
  }

  /** With the keyboard. A finger that taps must find the map where it was. */
  function reached(event: FocusEvent, spot: Spot) {
    if ((event.currentTarget as Element).matches(":focus-visible") && !fingers.size) show(spot);
  }
  // Something unfolds below: the map stays where it was.
  let stood = 0;
  $effect(() => {
    const [was, now] = [stood, height];
    stood = height;
    if (now === awaited) return void (awaited = undefined);
    if (!was || !now || !seenOnce || solid || shown) return;
    untrack(() => {
      // It was just put into view for this height.
      if (whole && !strayed) return;
      const lower = ({ x, y }: Spot): Spot => ({ x, y: y + (now - was) / 2 / scale });
      middle = lower(middle);
      if (fitted) fitted = { ...fitted, middle: lower(fitted.middle) };
    });
  });

  // Fingers. One moves the map or a mark, two zoom and turn.
  const fingers = new Map<number, Spot>();
  let dragged = false;
  let from: Spot | undefined;
  /** The finger that paints now, and since when. */
  let painter: number | undefined;
  let began = 0;
  let strewn: Spot | undefined;
  const neat = (value: number) => Math.round(value * 10) / 10;
  const fingerAt = (event: MouseEvent): Spot => {
    const rect = view!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  function down(event: PointerEvent) {
    // The middle button of a mouse always moves the map.
    const moves = event.button === 1;
    if ((event.button && !moves) || (event.target as Element).closest(".still")) return;
    // Phones go back when a finger comes in from the side.
    if (brush && event.pointerType === "touch" && Math.min(event.clientX, innerWidth - event.clientX) < 14) return;
    if (moves) event.preventDefault();
    fingers.set(event.pointerId, fingerAt(event));
    dragged = fingers.size > 1;
    if (painter !== undefined) finish(performance.now() - began < 400);
    if (brush && !dragged && !moves) [painter, began] = [event.pointerId, performance.now()];
    from = fingerAt(event);
    strewn = undefined;
    held = undefined;
    if (!editing || brush || dragged) return;
    const grip = (event.target as Element).closest<HTMLElement>("[data-mark], [data-corner]")?.dataset;
    const room = rooms.find((one) => one.id === (grip?.corner ?? grip?.mark));
    // Only what is picked moves. Everything else moves the map, so nothing shifts by accident.
    if (!grip || (grip.corner ?? grip.mark) !== picked && room?.place !== picked) return;
    if (grip.corner && room) held = { id: room.id, spot: { x: room.x + room.wide, y: room.y + room.deep }, corner: true };
    else if (grip.mark) held = { id: grip.mark, spot: (room && middleOf(room)) ?? spots.get(grip.mark) ?? [...scenery, ...stairs, ...pins].find((one) => one.id === grip.mark)! };
  }
  /** The end of a stroke, if there is one. */
  function finish(dropped: boolean) {
    painter = undefined;
    if (strewn) onpainted?.(dropped);
    strewn = undefined;
  }
  function colour(spot: Spot) {
    if (!brush || (strewn && Math.hypot(spot.x - strewn.x, spot.y - strewn.y) < Math.min(0.24, brush.wide / 2.4))) return;
    onpaint?.(spot, !strewn);
    strewn = spot;
  }
  function move(event: PointerEvent) {
    const was = fingers.get(event.pointerId);
    if (!was || !from) return;
    const now = fingerAt(event);
    // A tap is never quite still.
    if (!dragged && Math.hypot(now.x - from.x, now.y - from.y) < 6) return;
    if (!dragged && painter === event.pointerId) colour(ground(from));
    dragged = true;
    if (!view!.hasPointerCapture(event.pointerId)) view!.setPointerCapture(event.pointerId);
    const other = [...fingers].find(([one]) => one !== event.pointerId)?.[1];
    fingers.set(event.pointerId, now);
    const [a, b] = [ground(was), ground(now)];
    if (other) {
      const before = Math.hypot(was.x - other.x, was.y - other.y);
      if (before < 1) return;
      const angle = Math.atan2(now.y - other.y, now.x - other.x) - Math.atan2(was.y - other.y, was.x - other.x);
      const turned = Math.atan2(Math.sin(angle), Math.cos(angle));
      change(Math.hypot(now.x - other.x, now.y - other.y) / before, solid ? turned : 0, { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 });
    } else if (held) held = { ...held, spot: { x: held.spot.x + b.x - a.x, y: held.spot.y + b.y - a.y } };
    else if (painter === event.pointerId) colour(b);
    else {
      steered = true;
      middle = { x: middle.x + a.x - b.x, y: middle.y + a.y - b.y };
      keep();
    }
  }
  function up(event: PointerEvent) {
    if (!fingers.delete(event.pointerId)) return;
    if (painter === event.pointerId) finish(event.type !== "pointerup");
    if (dragged && event.type === "pointerup") {
      const room = held?.corner && known.find((one) => one.id === held!.id);
      if (room) onsize?.(room.id, neat(room.wide), neat(room.deep));
      else if (held) onmove?.(held.id, held.spot);
    }
    held = undefined;
  }
  function tapped(event: MouseEvent) {
    if (dragged || !editing || (event.target as Element).closest("button, .still")) return;
    const rect = view!.getBoundingClientRect();
    const spot = ground({ x: event.clientX - rect.left, y: event.clientY - rect.top });
    if (brush) {
      colour(spot);
      return finish(false);
    }
    const laid = under(things.filter((one) => one.sown), fingerAt(event), (one) => px(one, 0.12));
    if (laid) return void (picked = laid.id);
    const room = here.findLast((one) => inside(one, spot));
    picked = room?.place ?? room?.id;
  }
  /** Closer with one finger, and all the way out again. */
  function twice(event: MouseEvent) {
    if (editing || (event.target as Element).closest("button, .still")) return;
    if (scale >= 250) fit();
    else change(1.6, 0, fingerAt(event));
  }
  function wheel(event: WheelEvent) {
    event.preventDefault();
    const rect = view!.getBoundingClientRect();
    change(Math.exp(-clamp(event.deltaY, -60, 60) / 240), 0, { x: event.clientX - rect.left, y: event.clientY - rect.top });
  }
  $effect(() => {
    // Svelte's own are passive, and this one must not scroll the page.
    view?.addEventListener("wheel", wheel, { passive: false });
    return () => view?.removeEventListener("wheel", wheel);
  });

  const arrows: Record<string, Spot> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };
  function nudge(event: KeyboardEvent, mark: string, spot: Spot) {
    const step = arrows[event.key];
    if (picked !== mark || !step) return;
    event.preventDefault();
    onmove?.(mark, { x: spot.x + step.x * 0.15, y: spot.y + step.y * 0.15 });
  }
  function stretch(event: KeyboardEvent, room: Room) {
    const step = arrows[event.key];
    if (!step) return;
    event.preventDefault();
    onsize?.(room.id, neat(Math.max(0.4, room.wide + step.x * 0.1)), neat(Math.max(0.3, room.deep + step.y * 0.1)));
  }
  function pick(mark: string) {
    if (dragged || brush) return;
    if (editing) picked = picked === mark ? undefined : mark;
    else open = open === mark ? undefined : mark;
  }
  /** What is looked at, for putting something new there. */
  export const centre = (): Spot => ({ x: neat(middle.x), y: neat(middle.y) });
  export const spotOf = (id: string): Spot | undefined => {
    const room = known.find((one) => one.id === id || one.place === id);
    return room ? middleOf(room) : (spots.get(id) ?? things.find((one) => one.id === id));
  };
  /** Where whatever is picked is, and the room that it is. */
  const chosen = $derived.by(() => {
    if (!editing || !picked) return undefined;
    const room = here.find((one) => one.id === picked || one.place === picked);
    const spot = room ? middleOf(room) : around.some((one) => one.id === picked) ? spots.get(picked) : [...things, ...steps, ...stuck].find((one) => one.id === picked);
    return spot && { room, spot, id: picked };
  });
  $effect(() => {
    if (picked && !held) untrack(() => show(chosen?.spot));
  });
  async function shut() {
    const was = open;
    open = undefined;
    await tick();
    document.getElementById(`${id}-${was}`)?.focus();
  }
  const told = (place: MapPlace) =>
    [
      ...at(place.id).map((one) => `${one.name}${one.self ? ", whom you play," : ""} is ${whereabouts(one)}`),
      ...coming(place.id).map((one) => `${one.name} is on the way here`),
    ].join(". ");
  const kinds: Record<Kind, string> = { trees: "Trees", hill: "Hill", water: "Water", house: "House", fire: "Fire", well: "Well", boat: "Boat", lamp: "Lamp", rock: "Rock", bush: "Bush", exit: "Way out", other: "Thing" };
  const partName = (one: Room) => one.name || (one.high !== undefined && !one.ground ? "Raised part" : ({ ground: "Ground", paved: "Paved ground", water: "Water", growth: "Green ground", open: "Bare ground", rise: "Height", building: "Building", wall: "Wall", colour: "Colour" } as const)[one.ground ?? "ground"]);
  /** All that is no place, for the list. What a brush laid is too much for one. */
  const others = $derived([
    ...rooms.filter((one) => !one.place).map((one) => ({ id: one.id, floor: one.floor, name: walled(one) ? "Room" : partName(one) })),
    ...scenery.filter((one) => !one.sown).map((one) => ({ id: one.id, floor: one.floor, name: one.name ?? kinds[one.kind] })),
    ...stairs.map((one) => ({ id: one.id, floor: undefined, name: "Stairs" })),
    ...pins.map((one) => ({ id: one.id, floor: one.floor, name: one.note ? `Your mark: ${one.note}` : "Your mark" })),
  ]);
  const isPast = (one: MapPerson) => one.seen !== undefined || one.said;
  const usually = (one: MapPerson) => (list && homes[one.id] ? `. Usually at ${homes[one.id]}` : "");
  const say = (one: MapPerson) => (one.revealed ? "Here. Your character doesn’t know" : one.self ? "You are here" : one.said ? "Said to be here" : one.seen === undefined ? "Here now" : one.seen ? `Last seen here, ${one.seen}` : "Last seen here");
</script>

{#snippet usual(one: MapPerson)}
  {#if list && onhome && !one.self}<div class="usual"><Button small icon="house" onclick={() => onhome(one)}>Usual place<span class="unseen"> of {one.name}</span></Button></div>{/if}
{/snippet}

{#snippet who(place: MapPlace)}
  {#each at(place.id) as one (one.id)}
    <li class={{ past: isPast(one), revealed: one.revealed }}>
      <Portrait name={one.name} src={one.src} accent={one.accent} size="small" />
      <span><b>{one.name}</b>{say(one)}{usually(one)}</span>
      {@render usual(one)}
    </li>
  {/each}
  {#each coming(place.id) as one (one.id)}
    <li class={{ revealed: one.revealed }}>
      <Portrait name={one.name} src={one.src} accent={one.accent} size="small" />
      <span><b>{one.name}</b>On the way here{one.revealed ? ". Your character doesn’t know" : ""}{usually(one)}</span>
      {@render usual(one)}
    </li>
  {/each}
{/snippet}

{#snippet about(place: MapPlace)}
  {#if place.src}<img src={place.src} alt="" />{/if}
  {#if floors.length > 1}<p class="mut">{floors.find((one) => one.id === floorOf(place.id))?.name}</p>{/if}
  {#if place.text}<p>{place.text}</p>{/if}
  {#if unplayed}{#if !place.text}<p class="mut">Nothing is written about it.</p>{/if}
  {:else if place.loose}<p class="mut">Nothing is written about it yet.</p>
  {:else if !place.text}<p class="mut">You know no more about it yet.</p>{/if}
  {#if place.holds?.length}<p class="mut">In it: {place.holds.join(", ")}</p>{/if}
  {#if at(place.id).length || coming(place.id).length}<ul class="who">{@render who(place)}</ul>{/if}
  {#if !unplayed && place.id !== self?.place}<p class="mut">{place.been === undefined ? "You have only heard of it." : place.been ? `You were last here on ${place.been}.` : "You were here before."}</p>{/if}
  <div class="do">
    {#if ongo && place.id !== self?.place}<Button look="main" small icon="door" onclick={() => ongo(place)}>Go there</Button>{/if}
    {#if place.map && onopen}<Button small icon="map" onclick={() => onopen(place)}>Open its map</Button>
    {:else if onmake && !place.loose}<Button small icon="map" onclick={() => onmake(place)}>Make a map of it</Button>{/if}
    {#if place.loose && onkeep}<Button small icon="add" onclick={() => onkeep(place)}>Make it a place of this {unplayed ? "scene" : "story"}</Button>
    {:else if !place.loose && onwrite}<Button small icon="quill" onclick={() => onwrite(place)}>{place.text ? "Change the text" : "Write about it"}</Button>{/if}
  </div>
{/snippet}

{#snippet faces(crowd: readonly MapPerson[])}
  {#each crowd.slice(0, crowd.length > 4 ? 3 : 4) as one (one.id)}
    <span class={{ past: isPast(one), hearsay: one.said, revealed: one.revealed }}><Portrait name={one.name} src={one.src} accent={one.accent} size={solid ? "small" : "tiny"} /></span>
  {/each}
  {#if crowd.length > 4}<b>+{crowd.length - 3}</b>{/if}
{/snippet}

{#snippet own(place: MapPlace)}
  {#if place.map}<span class="own" aria-hidden="true"><Icon name="map" size={14} /></span>{/if}
{/snippet}

{#snippet called(place: MapPlace)}
  <span class="name" bind:offsetWidth={null, (wide) => size(place.id, { wide: wide ?? 0 })} bind:offsetHeight={null, (high) => size(place.id, { high: high ?? 0 })}>{place.name}{@render own(place)}<span class="unseen">{place.map ? `, with a map of its own${place.map.inside ? `, ${place.map.inside} inside` : ""}` : ""}{told(place) ? `. ${told(place)}` : ""}</span></span>
{/snippet}

{#if list}
  <ul class="list">
    {#each places as place (place.id)}
      <li class={{ now: place.id === self?.place }}>
        <h2>{place.name}</h2>
        {#if editing}
          {#if floors.length > 1}<p class="mut">{floors.find((one) => one.id === floorOf(place.id))?.name}</p>{/if}
          {@render beside?.(place.id)}
        {:else}{@render about(place)}{/if}
        {#if next(place.id).length}<p class="mut">From here to {next(place.id).map((one) => one.name).join(", ")}</p>{/if}
      </li>
    {/each}
    {#if away.length && !editing}
      <li>
        <h2>Somewhere else</h2>
        <ul class="who">
          {#each away as one (one.id)}
            <li class={{ past: isPast(one), revealed: one.revealed }}>
              <Portrait name={one.name} src={one.src} accent={one.accent} size="small" />
              <span><b>{one.name}</b>{one.somewhere ? "Somewhere you don’t know" : "On the way out of here"}{usually(one)}</span>
              {@render usual(one)}
            </li>
          {/each}
        </ul>
      </li>
    {/if}
    <!-- What else can be changed. -->
    {#each editing ? others : [] as one (one.id)}
      <li>
        <h2>{one.name}</h2>
        {#if floors.length > 1 && one.floor}<p class="mut">{floors.find((each) => each.id === one.floor)?.name}</p>{/if}
        {@render beside?.(one.id)}
      </li>
    {/each}
  </ul>
{:else}
  <div class="map" style={styleOf(paint)} bind:this={probe} inert={peek} aria-hidden={peek || undefined}>
    <!-- Fingers and the mouse are a shortcut: every mark is a button, and so are the steps for zooming, turning and putting something down. -->
    <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
    <div
      class={["view", look, { solid, changing: editing, painting: brush }]}
      bind:this={view}
      bind:clientWidth={width}
      bind:clientHeight={height}
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      onclick={tapped}
      ondblclick={twice}
    >
      <div class={["earth", { stars: paint.stars && !solid, themed: !picture }]}>
        {#if picture}
          <img
            class="under"
            src={picture}
            alt=""
            draggable="false"
            onload={(event) => {
              const { naturalHeight, naturalWidth } = event.currentTarget as HTMLImageElement;
              tall = naturalHeight / naturalWidth || tall;
            }}
            style:width="{span * scale}px"
            style:left="{px({ x: -span / 2, y: 0 }).x}px"
            style:top="{px({ x: 0, y: (-span * tall) / 2 }).y}px"
          />
        {/if}
        {#if look === "solid" && !flatOnly}<canvas bind:this={canvas} aria-hidden="true"></canvas>
        {:else}
          <svg aria-hidden="true" style:transform="translate({(fromX - middle.x) * scale}px, {(fromY - middle.y) * scale}px)">
            {#if !picture}{#if !indoors}
              <!-- What the persona knows is one piece of land. It grows with the story. -->
              {#each ["mist", "shore", "land"] as layer (layer)}
                <g class={layer} style:--wide="{scale * 0.62}px">
                  {#each painted.filter((one) => one.ground) as one (one.id)}<path d={lineOf(one.line)} style:stroke-width="{(one.wide + 0.16) * scale + (layer === 'land' ? 0 : 26)}px" />{/each}
                  {#each here.filter((one) => one.ground && one.ground !== "colour") as one (one.id)}<path class={{ whole: one.line === undefined }} d={outlines(one).map((edge) => lineOf(edge) + (one.line === undefined ? "z" : "")).join("")} style:stroke-width="{(one.line ?? 0.1) * scale + (layer === 'land' ? 0 : 26)}px" />{/each}
                  {#each roads as road, index (index)}<path d={road} />{/each}
                  {#each land as { x, y }, index (index)}<ellipse cx={x} cy={y + 6} rx={Math.max(scale * 0.62, 66)} ry={Math.max(scale * 0.5, 56)} />{/each}
                  {#each [...bridged, ...filled] as one, index (index)}{const { x, y } = $derived(drawn(one))}<circle cx={x} cy={y} r={one.wide * scale + (layer === "land" ? 0 : 6)} />{/each}
                  <path class="dots" d={grounded} style:--wide="{scale * 0.84}px" />
                </g>
              {/each}
              {/if}
              {#if here.length || indoors}<Rooms rooms={here} below={neighbour(-1)} px={drawn} {scale} {proposed} picked={chosen?.room?.id} />{/if}
              <g class="painted">{#each painted as one (one.id)}<path d={lineOf(one.line)} style:stroke={paintOf(one)} stroke-width={one.wide * scale} />{/each}</g>
              {#each visible as one (one.id)}
                <g class={["thing", proposed[one.id]]} transform="translate({drawn(one).x} {drawn(one).y}) scale({Math.max(0.6, scale / 118) * (one.size ?? 1)})"><MapThing {...one} tree={paint.tree} house={paint.house} /></g>
              {/each}
            {/if}
            <g class="ways">{#each roads as road, index (index)}<path d={road} />{/each}</g>
          </svg>
        {/if}
        {#if self && lit && spots.has(self.place) && !solid}
          {const { x, y } = $derived(px(spots.get(self.place)!))}
          <span class="glow" style:left="{x}px" style:top="{y}px"></span>
        {/if}
      </div>
      {#if editing && !brush}
        {#each picture ? [] : things.filter((one) => !one.fixed && (!one.sown || one.id === picked)) as one, index (one.id)}
          {const { x, y } = $derived(px(one))}
          <button type="button" class={["grip", { picked: picked === one.id }]} data-mark={one.id} style:left="{x}px" style:top="{y}px" aria-pressed={picked === one.id} aria-label="{one.name ?? kinds[one.kind]} {index + 1}" onclick={() => pick(one.id)} onkeydown={(event) => nudge(event, one.id, one)} onfocus={(event) => reached(event, one)}></button>
        {/each}
        {#each here.filter((one) => !one.place) as one, index (one.id)}
          {const { x, y } = $derived(px(middleOf(one), high(middleOf(one))))}
          <button type="button" class={["grip", { picked: picked === one.id }]} data-mark={one.id} style:left="{x}px" style:top="{y}px" aria-pressed={picked === one.id} aria-label={walled(one) ? `Hall ${index + 1}` : `${partName(one)} ${index + 1}${one.high ? `, ${one.high < 0 ? `${-one.high} down` : `${one.high} up`}` : ""}`} onclick={() => pick(one.id)} onkeydown={(event) => nudge(event, one.id, middleOf(one))}></button>
        {/each}
        {#each chosen?.room && chosen.room.line === undefined ? [chosen.room] : [] as room (room.id)}
          {const { x, y } = $derived(px({ x: room.x + room.wide, y: room.y + room.deep }))}
          <button type="button" class="corner" data-corner={room.id} style:left="{x}px" style:top="{y}px" aria-label="Corner. The arrow keys make it larger or smaller" onkeydown={(event) => stretch(event, room)}></button>
        {/each}
      {/if}
      {#if solid}
        <!-- A picture of one's own always looks at whoever looks at it. -->
        {#each things.filter((one) => one.made && "src" in one.made) as one (one.id)}
          {const { x, y } = $derived(px(one, high(one)))}
          <img class="standing" src={one.made && "src" in one.made ? one.made.src : undefined} alt="" draggable="false" style:left="{x}px" style:top="{y}px" style:width="{0.4 * scale * (one.size ?? 1)}px" style:z-index={Math.max(0, Math.round(y))} />
        {/each}
      {/if}
      {#each written as one (one.id)}
        {const { x, y } = $derived(px(one.at, one.high))}
        <span class={["written", proposed[one.id]]} style:left="{x}px" style:top="{y}px">{one.name}</span>
      {/each}
      {#each steps as one (one.id)}
        {const { x, y } = $derived(px(one))}
        {const { up, to } = $derived(leads(one))}
        <button
          type="button"
          class={["stairs", { picked: picked === one.id }]}
          data-mark={one.id}
          style:left="{x}px"
          style:top="{y}px"
          aria-label="Stairs {up ? 'up' : 'down'} to {to?.name ?? 'nowhere yet'}"
          onclick={() => (editing ? pick(one.id) : !dragged && to && (floor = to.id))}
          onkeydown={(event) => nudge(event, one.id, one)}
        ><Icon name="stairs" size={20} /></button>
      {/each}
      {#each stuck as one (one.id)}
        {const { x, y } = $derived(px(one))}
        {#if editing}
          <button type="button" class={["pin", { picked: picked === one.id }, proposed[one.id]]} data-mark={one.id} style:--pin={colourOf(one.colour)} style:left="{x}px" style:top="{y}px" aria-pressed={picked === one.id} aria-label="Your mark{one.note ? `: ${one.note}` : ''}" onclick={() => pick(one.id)} onkeydown={(event) => nudge(event, one.id, one)}>{#if one.src}<img src={one.src} alt="" />{:else}<Icon name={one.icon} size={16} />{/if}</button>
        {:else}<span class="pin" role="img" aria-label="Your mark{one.note ? `: ${one.note}` : ''}" title={one.note} style:--pin={colourOf(one.colour)} style:left="{x}px" style:top="{y}px">{#if one.src}<img src={one.src} alt="" />{:else}<Icon name={one.icon} size={16} />{/if}</span>{/if}
      {/each}
      {#each marks as place (place.id)}
        {const spot = $derived(spots.get(place.id)!)}
        {const room = $derived(here.find((one) => one.place === place.id))}
        {const low = $derived(px(room ? labelAt(room) : spot, high(spot)))}
        {const crowd = $derived(at(place.id))}
        <button
          type="button"
          id="{id}-{place.id}"
          data-mark={place.id}
          class={["mark", { now: place.id === self?.place, loose: place.loose, heard: place.been === undefined, held: held?.id === place.id, picked: picked === place.id, within: indoors, unnamed: unnamed.has(place.id) }, proposed[place.id]]}
          style:--room="{indoors ? Math.max(64, (room?.wide ?? 1.4) * scale - 10) : 172}px"
          style:left="{low.x}px"
          style:top="{low.y}px"
          style:z-index={solid ? Math.max(0, Math.round(low.y)) : undefined}
          style:--rise="{above(place, spot, low)}px"
          aria-expanded={editing ? undefined : place.id === open}
          aria-pressed={editing ? picked === place.id : undefined}
          onclick={() => pick(place.id)}
          onkeydown={(event) => nudge(event, place.id, spot)}
          onfocus={(event) => reached(event, spot)}
        >
          {#if (solid || indoors) && unnamed.has(place.id)}<span class="sign bare spare" style:top="{((sizes.get(place.id)?.high ?? 0) - 28) / 2}px"><Icon name={place.icon ?? "place"} size={15} /></span>{/if}
          {#if solid}
            {@render called(place)}
            <span class="room"></span>
          {:else}
            {#if !indoors}<span class={["sign", { bare: !place.src }]}>
              {#if place.src}<img src={place.src} alt="" draggable="false" />{:else}<Icon name={place.icon ?? "place"} size={19} />{/if}
            </span>{/if}
            {@render called(place)}
          {/if}
          {#if crowd.length}<span class="crowd" aria-hidden="true">{@render faces(crowd)}</span>{/if}
        </button>
      {/each}
      <!-- The places say in words who is on the way. -->
      {#each passing as { one, gait, at } (one.id)}
        {const low = $derived(px(at, high(at)))}
        <span
          class={["walker", { left: at.left, revealed: one.revealed, stands: target(one, gait) === gait.done, quiet: around.some((place) => { const near = px(spots.get(place.id)!); return Math.abs(near.x - low.x) < 90 && low.y - near.y > -66 && low.y - near.y < 100; }) }]}
          style:left="{low.x}px"
          style:top="{low.y}px"
          style:z-index={solid ? Math.max(0, Math.round(low.y)) + 1 : undefined}
          aria-hidden="true"
        >
          <span class="body"><Portrait name={one.name} src={one.src} accent={one.accent} size="small" /></span>
          <span class="name">{one.name}</span>
        </span>
      {/each}
      {#each away.filter((one) => one.heading) as one (one.id)}<p class="unseen">{one.name} is on the way out of here</p>{/each}
      {#if lost.length && !editing}
        <p class="lost still">{@render faces(lost)}<span>{lost.map((one) => one.name).join(", ")}: somewhere you don’t know</span></p>
      {/if}
      {#if chosen && beside && !held}
        {const at = $derived(px(chosen.spot))}
        {const half = $derived(chosen.room && !solid ? (chosen.room.deep * scale) / 2 : around.some((one) => one.id === chosen!.id) && !solid ? 62 : 40)}
        <div class="beside still" style:left="clamp(130px, {at.x}px, calc(100% - 130px))" style:top="{at.y + half + 84 > height ? Math.max(8, at.y - half - 68) : at.y + half + 14}px">{@render beside(chosen.id)}</div>
      {/if}
      {#if indoors && !here.length}<p class="none">Nothing is on this floor yet.{editing ? " “Room” puts the first one here." : " “Add” puts the first room here."}</p>{/if}
      {#if level && !peek}<div class="lifts still"><Lift {floors} bind:floor={() => level!, (to) => (floor = to)} self={self && floorOf(self.place)} people={crowds} onadd={editing ? onfloor : undefined} /></div>{/if}
      {#if !peek}<div class="zoom still">
        <!-- Fingers do these three themselves: two of them, or two taps to come closer. While one changes the map, two taps do something else. -->
        <div class={["hands", { always: editing }]}>
        <IconButton icon="add" label="Closer" disabled={scale >= most} onclick={() => change(1.35)} />
        <IconButton icon="less" label="Further away" disabled={scale <= least} onclick={() => change(1 / 1.35)} />
        {#if solid}<IconButton icon="retry" label="Turn it" onclick={() => change(1, Math.PI / 6)} />{/if}
        </div>
        {#if !shown && (strayed || (self && !lit))}<button type="button" class="me" onclick={home}><Icon name={self ? "place" : "map"} size={19} />{self ? "Find me" : "All of it"}</button>{/if}
      </div>{/if}
    </div>
    {#if shown}
      <section class="note" aria-labelledby="{id}-shown">
        <header>
          <h2 id="{id}-shown">{shown.name}</h2>
          <IconButton icon="close" label="Close {shown.name}" onclick={shut} />
        </header>
        {@render about(shown)}
        {#if next(shown.id).length}
          <h3>From here to</h3>
          <div class="on">
            {#each next(shown.id) as one (one.id)}<button type="button" onclick={() => (open = one.id)}>{one.name}<Icon name="next" size={14} /></button>{/each}
          </div>
        {/if}
      </section>
    {/if}
  </div>
{/if}

<style>
  .map {
    --dark: light-dark(0, 1);
    position: relative;
    /* Its marks lie over each other by large numbers, which must not count outside of it. */
    isolation: isolate;
    display: flex;
    min-height: 0;
    height: 100%;
  }
  .view {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: hidden;
    cursor: grab;
    touch-action: none;
    user-select: none;
  }
  .view:active {
    cursor: grabbing;
  }
  /* The note stands in that corner. */
  .view:has(+ .note) {
    --free-right: 0px;
  }
  /* The map has no frame. It fades out where the page begins. */
  .earth {
    position: absolute;
    inset: 0;
    overflow: hidden;
    mask-image: linear-gradient(#0000, #000 9%, #000 91%, #0000), linear-gradient(90deg, #0000, #000 6%, #000 94%, #0000);
    mask-composite: intersect;
    pointer-events: none;
  }
  /* What lies around the land, down to where the page begins. */
  .themed {
    background: radial-gradient(75% 70% at 50% 50%, var(--m-back) 40%, #0000);
  }
  .stars {
    background:
      radial-gradient(1.5px 1.5px at 30px 40px, #fff, #0000) 0 0 / 130px 110px,
      radial-gradient(1px 1px at 90px 80px, #fffc, #0000) 0 0 / 97px 143px,
      radial-gradient(85% 80% at 50% 50%, var(--m-back) 50%, #0000);
  }
  .earth > svg,
  canvas,
  .under {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .standing {
    position: absolute;
    translate: -50% -100%;
    height: auto;
    pointer-events: none;
  }
  .under {
    right: auto;
    bottom: auto;
    max-width: none;
    height: auto;
    mask-image: linear-gradient(#0000, #000 12%, #000 88%, #0000), linear-gradient(90deg, #0000, #000 9%, #000 91%, #0000);
    mask-composite: intersect;
  }
  .earth > svg {
    overflow: visible;
    will-change: transform;
  }
  .earth > svg path {
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .ways path,
  .mist path,
  .shore path,
  .land path {
    fill: none;
  }
  .land path {
    stroke-width: var(--wide);
  }
  .mist {
    stroke: color-mix(in srgb, var(--m-shore) 55%, var(--m-back));
    fill: color-mix(in srgb, var(--m-shore) 55%, var(--m-back));
    filter: blur(22px);
  }
  .mist path,
  .shore path {
    stroke-width: calc(var(--wide) + 26px);
  }
  .mist ellipse {
    stroke-width: 40px;
  }
  .shore {
    stroke: var(--m-shore);
    fill: var(--m-shore);
    filter: blur(5px);
  }
  .shore ellipse {
    stroke-width: 22px;
  }
  .land {
    stroke: var(--m-land);
    fill: var(--m-land);
    filter: blur(2.5px);
  }
  .land ellipse {
    stroke: none;
  }
  .ways path {
    stroke: var(--m-way);
    stroke-width: 2.5px;
    stroke-dasharray: 1 8;
  }
  .picture .ways path {
    stroke: var(--lamplight);
    filter: drop-shadow(0 0 2px #000);
  }
  /* The lamp is where you are. */
  .glow {
    position: absolute;
    width: 300px;
    height: 240px;
    translate: -50% -50%;
    background: radial-gradient(closest-side, color-mix(in srgb, var(--lamplight) 46%, #0000), #0000);
    animation: breathe 5s ease-in-out infinite;
  }
  @keyframes breathe {
    50% {
      opacity: 0.72;
      scale: 1.06;
    }
  }
  .mark {
    position: absolute;
    display: grid;
    justify-items: center;
    width: max-content;
    min-width: 64px;
    max-width: var(--room, 172px);
    /* The sign stands on the spot, the name under it. */
    translate: -50% -25px;
  }
  .mark,
  .walker {
    z-index: 1;
  }
  .mark:focus-visible,
  .mark[aria-expanded="true"] {
    z-index: 2;
  }
  /* Whoever sets out comes from behind the name of the place, and does not cover it. */
  .walker.quiet {
    z-index: 0;
  }
  .within {
    translate: -50% -12px;
  }
  .within .name {
    margin: 0;
    box-shadow: none;
  }
  .within:not(.now) .name {
    background: color-mix(in srgb, var(--panel) 72%, #0000);
  }
  .own {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    margin-left: 5px;
    padding: 0 5px;
    border-radius: min(var(--r), 7px);
    background: var(--brass);
    color: #2a1410;
    font: 700 13px/19px var(--ui);
    vertical-align: 1px;
  }
  .stairs {
    position: absolute;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    translate: -50% -50%;
    color: var(--ink);
  }
  .stairs::before {
    position: absolute;
    z-index: -1;
    width: 32px;
    height: 32px;
    border-radius: min(var(--r), 9px);
    background: var(--panel);
    box-shadow: 0 1px 7px #0004;
    content: "";
  }
  .stairs {
    isolation: isolate;
  }
  .stairs:hover::before {
    background: var(--soft);
  }
  .corner {
    position: absolute;
    z-index: 2;
    width: 44px;
    height: 44px;
    translate: -50% -50%;
    cursor: nwse-resize;
  }
  .corner::before {
    display: block;
    width: 14px;
    height: 14px;
    margin: auto;
    border: 2px solid var(--panel);
    border-radius: 50%;
    background: var(--ink);
    box-shadow: 0 1px 5px #0006;
    content: "";
  }
  .lifts {
    position: absolute;
    top: 12px;
    left: 12px;
    z-index: 3000;
    display: flex;
    max-width: calc(100% - 24px);
    cursor: default;
  }
  .none {
    position: absolute;
    top: 42%;
    left: 50%;
    width: max-content;
    max-width: 80%;
    translate: -50% 0;
    color: var(--mut);
    text-align: center;
  }
  .solid .mark {
    /* The feet stand on the spot, the name floats over the roof. */
    translate: -50% calc(-100% + 8px);
    grid-template-rows: auto;
  }
  .solid .mark:not(:has(.crowd)) {
    translate: -50% -100%;
  }
  .room {
    height: max(0px, var(--rise) - 26px);
  }
  .solid .mark:not(:has(.crowd)) .room {
    height: var(--rise);
  }
  .solid .crowd {
    filter: drop-shadow(0 3px 2px #0007);
  }
  .mark.picked,
  .changing .picked:not(.mark) {
    cursor: move;
    touch-action: none;
  }
  .painting {
    cursor: crosshair;
  }
  .painting :is(.mark, .stairs) {
    pointer-events: none;
  }
  .pin {
    position: absolute;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    /* Dark on a light colour, and the other way round. */
    color: #fff;
    color: oklch(from var(--pin, var(--acc)) clamp(0.2, (0.66 - l) * 1000, 1) 0 0);
    background: var(--pin, var(--acc));
    border: 2px solid #fff;
    border-radius: 50% 50% 50% 4px;
    box-shadow: 0 2px 6px #0006;
    translate: 0 -100%;
    rotate: -45deg;
    transform-origin: 0 100%;
  }
  .pin > :global(svg) {
    rotate: 45deg;
  }
  .pin:has(img) {
    width: 44px;
    height: 44px;
    background: var(--pin, var(--panel));
  }
  .pin img {
    width: 28px;
    height: 28px;
    object-fit: contain;
    rotate: 45deg;
  }
  .grip {
    position: absolute;
    width: 44px;
    height: 44px;
    translate: -50% -50%;
    border-radius: 50%;
  }
  .grip:hover {
    background: color-mix(in srgb, var(--ink) 18%, #0000);
  }
  .grip.picked,
  .stairs.picked {
    border-radius: 50%;
    outline: 3px solid var(--ink);
    outline-offset: 2px;
  }
  .mark.picked .name {
    outline: 3px solid var(--ink);
  }
  /* The assistant's draft: soft, until it is kept. */
  .mark.new,
  .mark.moved {
    opacity: 0.82;
  }
  .mark:is(.new, .moved) .name,
  .mark:is(.new, .moved) .sign {
    outline: 2px dashed var(--acc);
    outline-offset: 2px;
  }
  .painted path {
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
    filter: blur(2.5px);
  }
  .thing.new {
    opacity: 0.6;
    filter: drop-shadow(0 0 5px var(--acc)) drop-shadow(0 0 1px var(--acc));
  }
  .gone {
    opacity: 0.3;
  }
  .beside {
    position: absolute;
    z-index: 3001;
    translate: -50% 0;
    cursor: default;
    animation: rise 0.22s ease;
  }
  .walker {
    position: absolute;
    display: grid;
    justify-items: center;
    translate: -50% -34px;
    animation: arrive 0.5s ease;
    pointer-events: none;
  }
  .solid .walker {
    translate: -50% -100%;
  }
  .body {
    filter: drop-shadow(0 3px 2px #0007);
    transform-origin: 50% 100%;
    animation: tread 0.62s ease-in-out infinite;
  }
  .stands .body {
    animation: none;
  }
  .walker .name {
    order: 1;
    font: 600 13px/1.2 var(--ui);
  }
  /* Its name would lie on that of the place. */
  .quiet .name {
    display: none;
  }
  .solid .walker .name {
    order: -1;
    margin: 0 0 2px;
  }
  @keyframes tread {
    0%,
    100% {
      rotate: -5deg;
    }
    25%,
    75% {
      translate: 0 -4px;
    }
    50% {
      rotate: 5deg;
    }
  }
  @keyframes arrive {
    from {
      opacity: 0;
    }
  }
  .lost {
    position: absolute;
    bottom: 12px;
    left: calc(12px + var(--free-left, 0px));
    z-index: 3000;
    display: flex;
    align-items: center;
    gap: 9px;
    max-width: calc(100% - 90px - var(--free-right, 0px) - var(--free-left, 0px));
    margin: 0;
    padding: 5px 13px 5px 7px;
    border-radius: var(--r);
    background: var(--panel);
    box-shadow: 0 2px 14px #0003;
    font-size: 14px;
    line-height: 1.3;
  }
  .held {
    z-index: 2;
    filter: drop-shadow(0 6px 5px #0006);
  }
  .sign {
    display: grid;
    place-items: center;
    width: 64px;
    height: 48px;
    overflow: hidden;
    border: 2px solid var(--panel);
    border-radius: min(var(--r), 9px);
    background: var(--wine);
    box-shadow: 0 3px 12px #0005;
    color: var(--lamplight);
    transition: border-color 0.3s ease, box-shadow 0.3s ease;
  }
  .sign img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .now .sign {
    border-color: var(--brass);
    box-shadow: 0 0 22px 4px color-mix(in srgb, var(--lamplight) 60%, #0000);
  }
  /* A place without a picture is a small sign, so that the pictures and faces stand out. */
  .sign.bare {
    width: 36px;
    height: 36px;
    margin-top: 7px;
    border-radius: 50%;
  }
  .loose .sign {
    border: 2px dashed var(--edge);
    background: var(--soft);
    color: var(--ink);
  }
  .mark:hover .sign,
  .mark[aria-expanded="true"] .sign {
    border-color: var(--ink);
  }
  /* On the ground, as on a printed map: no button, and under every mark. */
  .written {
    position: absolute;
    max-width: 160px;
    translate: -50% -50%;
    color: var(--ink);
    font: 600 14px/1.2 var(--ui);
    text-align: center;
    text-shadow: 0 0 3px var(--panel), 0 0 5px var(--panel), 0 0 9px var(--panel);
    text-wrap: balance;
    pointer-events: none;
  }
  .changing .written {
    translate: -50% 14px;
  }
  .name {
    margin-top: 3px;
    padding: 1px 8px;
    border-radius: min(var(--r), 9px);
    background: var(--panel);
    box-shadow: 0 1px 7px #0003;
    color: var(--ink);
    font: 700 14px/1.25 var(--ui);
    overflow-wrap: break-word;
    text-wrap: balance;
  }
  .mark .name {
    transition: opacity 0.25s ease;
  }
  /* There is no room for its name just now. What cannot be seen is not in the way of a finger. */
  .unnamed {
    pointer-events: none;
  }
  .unnamed > :is(.sign, .crowd) {
    pointer-events: auto;
  }
  .unnamed:not(:hover, :focus-visible) .name {
    opacity: 0;
  }
  .unnamed:hover {
    z-index: 2;
  }
  .sign.spare {
    position: absolute;
    left: 50%;
    width: 28px;
    height: 28px;
    margin: 0;
    translate: -50% 0;
  }
  .unnamed:is(:hover, :focus-visible) .spare {
    opacity: 0;
  }
  .now .name {
    background: var(--fill);
    color: var(--onfill);
  }
  /* Only heard of. */
  .heard .name {
    outline: 1.5px dashed var(--edge);
    outline-offset: -1.5px;
  }
  .crowd {
    display: flex;
    align-items: center;
    margin-top: 3px;
  }
  .crowd > * + * {
    margin-left: -5px;
  }
  .crowd b {
    margin-left: 3px;
    padding: 0 5px;
    border-radius: min(var(--r), 4px);
    background: var(--panel);
    font-size: 14px;
  }
  .past :global(.arch) {
    filter: grayscale(0.85) brightness(0.85);
  }
  /* Nobody in the story told you. */
  .revealed :global(.arch) {
    outline: 2px dotted var(--acc);
    outline-offset: 2px;
    opacity: 0.75;
  }
  .hearsay :global(.arch) {
    outline: 1.5px dashed var(--edge);
    outline-offset: 1px;
    filter: grayscale(0.85) brightness(0.85);
  }
  /* A page that has something of its own in a corner says how much room it takes. */
  .zoom {
    position: absolute;
    right: calc(12px + var(--free-right, 0px));
    bottom: 12px;
    display: flex;
    z-index: 3000;
    border-radius: var(--r);
    background: var(--panel);
    box-shadow: 0 2px 14px #0003;
    cursor: default;
  }
  .hands {
    display: flex;
  }
  .me {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    padding: 0 14px 0 11px;
    border-radius: var(--r);
    font-size: 15px;
    font-weight: 600;
  }
  .me:hover {
    background: var(--soft);
  }
  @media (hover: none) and (pointer: coarse) {
    .hands:not(.always) {
      display: none;
    }
  }
  .note {
    flex: none;
    width: 340px;
    margin: 8px 12px calc(12px + var(--free-below, 0px)) 0;
    padding: 14px 18px 22px;
    overflow-y: auto;
    border-radius: var(--r);
    background: var(--panel);
    box-shadow: 0 4px 26px #0003;
    animation: rise 0.35s ease;
  }
  @keyframes rise {
    from {
      opacity: 0;
      translate: 0 14px;
    }
  }
  .note header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  h2 {
    font-size: 25px;
    line-height: 1.15;
    overflow-wrap: anywhere;
  }
  h3 {
    margin: 18px 0 6px;
    font: 600 15px/1.3 var(--ui);
  }
  .note > :global(img),
  .list img {
    width: 100%;
    height: 170px;
    margin: 8px 0 10px;
    border-radius: min(var(--r), 5px);
    object-fit: cover;
  }
  p {
    margin: 6px 0;
  }
  .mut {
    color: var(--mut);
    font-size: 15px;
  }
  .who {
    display: grid;
    gap: 10px;
    margin: 12px 0;
  }
  .who li {
    display: flex;
    align-items: center;
    gap: 11px;
  }
  .who span {
    color: var(--mut);
    font-size: 15px;
    line-height: 1.35;
  }
  .who b {
    display: block;
    color: var(--ink);
    font-size: 16px;
  }
  .usual {
    margin-left: auto;
    flex: none;
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 12px;
  }
  .do:empty {
    display: none;
  }
  .on {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .on button {
    display: flex;
    align-items: center;
    gap: 5px;
    min-height: 36px;
    padding: 0 11px;
    border: 1.5px solid #0000;
    border-radius: var(--r);
    background: var(--knob);
    box-shadow: var(--low);
    color: var(--onknob);
    font-weight: 600;
    text-align: left;
  }
  .on button:hover {
    background: var(--knob-over);
  }
  .list {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr));
    align-items: start;
    gap: 14px;
    height: 100%;
    padding: 18px 18px calc(18px + var(--free-below, 0px));
    overflow-y: auto;
    align-content: start;
  }
  .list > li {
    padding: 14px 16px 16px;
    border-radius: var(--r);
    background: var(--panel);
    box-shadow: 0 2px 14px #0002;
  }
  .list > .now {
    box-shadow: 0 0 0 2px var(--brass), 0 0 24px color-mix(in srgb, var(--lamplight) 45%, #0000);
  }
  @media (prefers-reduced-motion: reduce) {
    .glow,
    .body,
    .walker,
    .beside,
    .note {
      animation: none;
    }
  }
  @media (max-width: 640px) {
    .map {
      flex-direction: column;
    }
    .note {
      width: auto;
      max-height: 52%;
      margin: 0;
      border-radius: var(--r-big) var(--r-big) 0 0;
    }
    .note > :global(img) {
      height: 120px;
    }
    .on button {
      min-height: 44px;
    }
    .list {
      padding: 12px 12px calc(12px + var(--free-below, 0px));
    }
  }
</style>
