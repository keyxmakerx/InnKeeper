<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { MapPlace as Place } from "../../protocol/MapPlace";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Empty from "../../ui/Empty.svelte";
  import { idOf, itemOf, ownOf, themeCalled } from "../../ui/ground";
  import GroundMap from "../../ui/GroundMap.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import type { Brush, MapPerson, MapPlace } from "../../ui/map";
  import { themeOf, themes } from "../../ui/map-themes";
  import MapActions from "../../ui/MapActions.svelte";
  import MapBar from "../../ui/MapBar.svelte";
  import MapBrush from "../../ui/MapBrush.svelte";
  import MapTools from "../../ui/MapTools.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { showPicture } from "../../ui/picture";
  import { scenes } from "../../ui/scenes";
  import TextField from "../../ui/TextField.svelte";
  import { toast, toasts } from "../../ui/toasts.svelte.ts";
  import WayBack from "../../ui/WayBack.svelte";
  import { NAME } from "../assistant/name";
  import { opener } from "../assistant/opener.svelte";
  import { Pictures } from "../characters/pictures.svelte";
  import { journey } from "../chat/journey.svelte";
  import { address } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import SyncNotice from "../shell/SyncNotice.svelte";
  import { drawnAs } from "./detail.svelte";
  import { MapDrafting } from "./drafting.svelte";
  import ItemLook from "./ItemLook.svelte";
  import MapKeeper from "./MapKeeper.svelte";
  import { DRAW_PLACE, onMap } from "../assistant/onmap.svelte";
  import { STOPPED } from "../assistant/talk.svelte";
  import MapSettings from "./MapSettings.svelte";
  import { again, freshName, type Making, toStore } from "./own/making";
  import Own from "./own/Own.svelte";
  import PaintWhere from "./PaintWhere.svelte";
  import { type MapOthers, MapPage, sceneMap } from "./page.svelte";
  import { SceneAsStory } from "./scene.svelte";
  import Things from "./Things.svelte";
  import UsualPlace from "./UsualPlace.svelte";

  type Props = Omit<Inside, "account"> & {
    story: string;
    /** `story` is the id of a scene. Its map has nobody on it. */
    isScene?: boolean | undefined;
    /** Whoever came from the story's page goes back there. */
    from?: "write" | undefined;
    /** While several people play it. */
    others?: MapOthers | undefined;
    /** Where one came from, if it is not the user's own story. */
    back?: string;
    /** Puts it in the message box of whoever plays along. */
    ongo?: ((name: string, place: string) => void) | undefined;
    /** The one of its maps to begin with. */
    map?: string | undefined;
  };
  let { data, story: id, isScene = false, map, from, others, back = address.play(id), ongo }: Props = $props();

  // The shell makes a new screen for another story.
  // svelte-ignore state_referenced_locally
  const page = isScene ? sceneMap(data, new SceneAsStory(data, id)) : new MapPage(data, id, undefined, () => others);
  // svelte-ignore state_referenced_locally
  const pictures = new Pictures(data);
  // svelte-ignore state_referenced_locally
  let problem = $state.raw(data.problem);
  onMount(() => {
    void page.open().then(() => map && page.visit(map));
    return data.subscribe(() => (problem = data.problem));
  });
  onDestroy(() => {
    page.close();
    // What it offers to undo is on this map.
    if (toasts.now?.undo) toasts.now = undefined;
    pictures.close();
  });

  const { maps, story } = page;

  // The map belongs to the story, so it keeps its colours. Around the map of a guest is
  // the table, which has them already and keeps them after it.
  // svelte-ignore state_referenced_locally
  if (!others?.guest) {
    const picture = $derived(story.saved?.picture ?? null);
    const scene = $derived(picture ? pictures.get(picture) : story.saved && scenes[0]!.src);
    $effect(() => pictures.want(picture));
    // Until it is there, the page stays as the story left it.
    $effect(() => {
      if (scene) void showPicture(scene, story.saved?.colours);
    });
    onDestroy(() => void showPicture(undefined));
  }

  /** What the assistant would change. It shows on the map until somebody decides. */
  const drafting = new MapDrafting(page);
  const ground = $derived(drafting.ground);
  const theme = $derived(themeOf(themeCalled(ground.theme.from), ownOf(ground.theme)));

  // What was just changed goes into the store before the page can be closed.
  const hidden = () => document.visibilityState === "hidden" && void maps.flush();
  const leaving = (event: BeforeUnloadEvent) => {
    if (!maps.isAtRisk()) return;
    event.preventDefault();
    void maps.flush();
  };

  const under = $derived(page.drawnAs === "painted" ? page.under : null);
  $effect(() => pictures.want(under));
  // What the assistant would change shows on the drawn map. A picture would cover it.
  const drawing = $derived(drawnAs(page, drafting.draft ? undefined : pictures.get(under)));
  /** The ground and the things lie under it, so there is nothing to paint on. */
  const isPicture = $derived(drawing.look === "picture");

  let view = $state<"map" | "list">("map");
  /** The place whose note is open. */
  let open = $state<string>();
  // The page has a button of its own for the assistant, so that none lies on the map.
  onMount(() => {
    opener.away = true;
    return () => (opener.away = false);
  });
  let settings = $state(false);
  let choosing = $state(false);
  let looking = $state(false);
  let naming = $state.raw<Place>();
  let name = $state("");
  /** Whose usual place is being chosen. */
  let settling = $state.raw<MapPerson>();
  /** What is being painted with. */
  let painting = $state<"shape" | "colour" | "thing" | "rub">();
  /** The choice of what the brush holds. */
  let picking = $state(false);
  let moving = $state(false);
  let brush = $state.raw<Brush>({
    hold: "things",
    mix: [],
    apart: "usual",
    alike: false,
    ground: "growth",
    colour: "leaf",
    wide: 0.6,
    wipe: false,
  });

  // Things of one's own

  $effect(() => page.loadPictures());
  let owning = $state(false);
  /** What somebody makes for the map. It stays when its sheet closes. */
  let making = $state.raw<Making>();
  let direct = $state(false);
  function make(what?: Making) {
    if (what) making = what;
    else if (making?.isKept) making = undefined;
    direct = !!what;
    owning = true;
  }
  /** Says why it was not kept. */
  async function keepOwn(made: Making): Promise<string | undefined> {
    const { work, isKept, where } = made;
    let picture = "picture" in work ? work.picture.id : undefined;
    if ("picture" in work && !picture) {
      try {
        picture = await maps.savePicture(maps.first, work.picture.bytes!);
      } catch {
        return "The picture could not be saved. Look whether you are connected, and try again.";
      }
      // It is not sent again if something else goes wrong.
      if (making?.id === made.id) making = { ...made, work: { picture: { ...work.picture, id: picture } } };
    }
    if (page.keepOwn(toStore(made, picture), isKept ? undefined : where)) return undefined;
    const { problem } = page;
    page.problem = undefined;
    return problem ?? "That could not be kept.";
  }
  function forgetOwn(id: string) {
    page.forgetOwn(id);
    if (!page.problem) toast("It is gone. Those on your maps are plain marks now.", () => page.undo());
  }

  /** The brush holds the first mix of the theme until somebody chooses. */
  function paint(as: NonNullable<typeof painting>) {
    page.beginPainting();
    const mix = brush.mix.length ? brush.mix : (page.sowing.mixes[0]?.mix ?? []);
    const hold = as === "rub" ? brush.hold : ({ shape: "ground", colour: "colour", thing: "things" } as const)[as];
    brush = { ...brush, mix, hold, wipe: as === "rub" };
    painting = as;
    picking = as !== "rub";
    moving = false;
  }
  function stopPainting() {
    painting = undefined;
    picking = moving = false;
  }
  function use(what: "shape" | "thing" | "colour" | "picture" | "rub") {
    if (what === "thing") {
      stopPainting();
      choosing = true;
      void page.lookElsewhere();
    } else if (what === "picture") settings = true;
    else if (what === painting) stopPainting();
    else paint(what);
  }

  // Why something was not done. The page goes on as before.
  $effect(() => {
    if (!page.problem) return;
    toast(page.problem);
    page.problem = undefined;
  });

  // What somebody may want after what they just did.
  $effect(() => {
    const { offer } = page;
    if (!offer) return;
    toast(offer.text, () => {
      offer.take();
      if (!page.problem) toast("It is done.", () => page.undo());
    }, offer.label);
    page.offer = undefined;
  });

  // What is known about each place

  const been = $derived(new Map(maps.knowing.places.map((one) => [one.place, one.been])));
  const inside = $derived(page.crowd.inside);
  const places = $derived(
    ground.spots.map(({ place }): MapPlace => {
      const piece = page.piece(place);
      const holds = ground.within.flatMap((one) =>
        one.inside === place ? [drafting.nameOf(one.place)] : [],
      );
      const [text, src] = [page.textOf(place), pictures.get(page.pictureOf(place))];
      return {
        id: place,
        name: drafting.nameOf(place),
        icon: "place",
        loose: !piece,
        ...(text ? { text } : {}),
        ...(src ? { src } : {}),
        ...(isScene || been.get(place) ? { been: page.lastAt(place) ?? "" } : {}),
        ...(holds.length ? { holds } : {}),
        ...(drafting.mapIn(place)
          ? { map: { inside: inside.get(place) ?? 0 }, building: "house" as const }
          : {}),
      };
    }),
  );
  $effect(() => {
    // Of a large map only those that are looked at, or an older phone reads pictures for a while.
    const all = view === "list" || (places.length <= 40 && !others?.guest);
    const shown = places.filter(({ id }) => all || id === open || (page.picked && idOf(page.picked) === id));
    for (const one of shown) pictures.want(page.pictureOf(one.id as Place));
  });
  const people = $derived(
    page.crowd.people.map((one): MapPerson => {
      const src = pictures.get(story.pieces.get(one.id)?.picture ?? null);
      return src ? { ...one, src } : one;
    }),
  );
  $effect(() => {
    for (const { id } of page.crowd.people) pictures.want(story.pieces.get(id)?.picture ?? null);
  });

  // A place that the persona does not know by now is not named.
  const homes = $derived(
    Object.fromEntries(
      [...page.homes].flatMap(([who, place]) =>
        page.haunts.includes(place) ? [[who, page.nameOf(place)]] : [],
      ),
    ),
  );

  function visit(map: string) {
    open = undefined;
    page.visit(map);
  }

  async function makePiece(place: Pick<MapPlace, "id" | "name">) {
    const piece = await page.makePiece(place.id as Place);
    if (!piece) return;
    const made: Place = `piece:${piece}`;
    if (maps.changing) page.picked = { place: made };
    else open = made;
    toast(`${place.name} is a place of this ${what} now`);
  }

  const listed = (names: readonly string[]) => new Intl.ListFormat("en").format(names);

  /** The map that this one lies in. */
  const outer = $derived(page.trail.at(-2));
  const subtitle = $derived.by(() => {
    if (isScene) return page.showHidden ? "With hidden places" : "Stories from this scene begin with it";
    const known = page.showHidden
      ? "With hidden places"
      : `As ${story.persona?.name || "your character"} knows it`;
    return maps.settings?.everyone && others ? `${known}. All of you see where everyone is` : known;
  });
  const what = $derived(isScene ? "scene" : "story");
  /** Where the text of a place is changed. */
  const writeAt = (place: string) => (isScene ? address.change(id) : address.write(id, place.slice("piece:".length)));
  const way = $derived(isScene ? address.change(id) : from ? address.write(id) : back);
  /** The largest map has the story's name, unless it was given one, and that stands above it. */
  const title = $derived(outer || ground.name || ground.somewhere ? page.nameOfMap(ground) : "Map");

  // Changing it

  /** Whether one draws on the map, or puts something new there. */
  let doing = $state<"draw" | "add">("draw");
  function begin(what: typeof doing) {
    open = undefined;
    doing = what;
    page.begin();
  }
  function finish() {
    stopPainting();
    drafting.drop();
    page.finish();
  }

  // Saying it in words
  const talk = $derived(onMap.talk);
  /** The words that somebody goes back to, to say them differently. */
  let sayAgain = $state.raw<{ words: string }>();
  const ideas = $derived(
    page.isInside
      ? [DRAW_PLACE, "A second floor with four rooms and stairs", "A platform in the largest room"]
      : [DRAW_PLACE, "A river from the north to the south", "A pine wood in the west"],
  );
  function say(words: string) {
    sayAgain = undefined;
    page.picked = page.joining = undefined;
    if (!talk?.choice) {
      // It says there how to choose an AI. The words wait here.
      sayAgain = { words };
      opener.open = true;
      return;
    }
    const { leftOut } = drafting;
    void talk.askMap(words).then(() => {
      // It answered in words, or not at all.
      const isShown = drafting.draft || drafting.leftOut !== leftOut;
      if (isShown) return;
      if (talk.problem) sayAgain = { words };
      if (talk.problem !== STOPPED) opener.open = true;
    });
  }

  function pick(item: typeof page.picked) {
    const { joining } = page;
    if (joining && item && "place" in item && item.place !== joining) {
      page.join(joining, item.place);
      page.joining = undefined;
    }
    page.picked = item;
  }

  type Action = Parameters<typeof MapActions>[1]["actions"][number];
  function actions(id: string): Action[] {
    const item = itemOf(ground, id);
    if (!item) return [];
    const off: Action = {
      icon: "remove",
      label: "Take off",
      onpick: () => {
        page.takeOff(item);
        if (!page.problem) toast("It is off the map.", () => page.undo());
      },
    };
    const look: Action = {
      icon: "edit",
      label: "Look",
      onpick: () => {
        looking = page.lift(item) !== undefined;
      },
    };
    const copy: Action = { icon: "copy", label: "One more", onpick: () => page.copy(item) };
    if (page.joining) {
      if (!("place" in item) || item.place === page.joining) return [];
      return [{ icon: "way", label: "To here", onpick: () => pick(item) }];
    }
    if ("stairs" in item) return [off];
    if ("marker" in item) return [look, off];
    if ("shape" in item) return [look, copy, off];
    if (!("place" in item)) {
      const place: Action = { icon: "place", label: "Place", onpick: () => page.makePlace(item) };
      return [look, copy, place, off];
    }
    const { place } = item;
    const call: Action = {
      icon: "quill",
      label: "Name",
      onpick: () => {
        name = page.nameOf(place);
        naming = place;
      },
    };
    const join: Action = {
      icon: "way",
      label: "Join",
      onpick: () => {
        page.picked = item;
        page.joining = place;
      },
    };
    const inner = page.mapIn(place);
    const isTown = inner?.shapes.some(({ ground }) => ground === "building");
    const rooms: Action = { icon: "door", label: isTown ? "Its map" : "Rooms", onpick: () => enter(place) };
    return [call, rooms, look, join, off];
  }
  /** Whether something else is decided first: what Keeper would change is not kept yet. */
  let entering = $state.raw<Place>();
  function enter(place: Place) {
    if (drafting.draft) return void (entering = place);
    open = undefined;
    doing = "add";
    page.makeMap(place);
  }
  function keepAndEnter() {
    const place = entering;
    entering = undefined;
    drafting.keep();
    if (place && !page.problem && ground.spots.some((one) => one.place === place)) enter(place);
  }

  const nameOf = (id: string) => {
    const item = itemOf(ground, id);
    return item && "place" in item ? page.nameOf(item.place) : "What is picked";
  };

  const offers = $derived.by(() => {
    if (doing === "draw") {
      if (isPicture) return ["picture"] as const;
      if (page.isInside) return ["room", "part", "thing", "picture"] as const;
      return ["shape", "thing", "colour", "picture", "rub"] as const;
    }
    if (isPicture) return page.isInside ? (["place", "floor"] as const) : (["place"] as const);
    if (page.isInside) return ["room", "part", "thing", "stairs", "floor"] as const;
    return ground.inside && !ground.spots.length ? (["room", "place", "thing"] as const) : (["place", "thing"] as const);
  });
  const isBlank = $derived.by(() => {
    if (!maps.changing || drafting.draft || painting || isPicture || view === "list") return false;
    const { spots, shapes, things, sown, markers, stairs } = ground;
    return ![spots, shapes, things, sown, markers, stairs].some((all) => all.length);
  });
  function add(what: "place" | "room" | "part" | "stairs" | "floor", count: number) {
    if (what === "room") page.addRooms(count);
    else if (what === "part") page.addPlatform();
    else if (what === "stairs") page.addStairs();
    else if (what === "floor") page.addFloor("above");
    else page.addPlace();
  }

  const used = $derived(
    [...new Set(ground.shapes.map(({ colour }) => colour))].filter((one) => one.startsWith("#")),
  );
  const floors = $derived(
    ground.floors.map((floor) => ({ ...floor, name: floor.name || "Ground floor" })),
  );
</script>

<svelte:document onvisibilitychange={hidden} />
<svelte:window onbeforeunload={leaving} />

{#snippet painter()}
  {#if view === "list"}
    <PaintWhere
      {ground}
      floor={page.floor}
      {brush}
      nameOf={(place) => page.nameOf(place)}
      onpaint={(area) => {
        const secret = brush.wipe ? undefined : page.secretOf(area);
        const isDone = page.paintThere(area, brush);
        const done = secret ? `It belongs to ${page.nameOf(secret)}, and is as hidden.` : "It is done.";
        if (!page.problem) toast(isDone ? done : "Nothing changed there.");
      }}
    />
  {/if}
  <MapBrush
    bind:brush
    bind:moving
    bind:choosing={picking}
    {theme}
    {used}
    offers={painting === "rub" ? undefined : [brush.hold]}
    things={page.sowing.things}
    mixes={page.sowing.mixes}
    onkeep={(name) => page.keepMix(name, brush.mix)}
    onforget={(id) => page.forgetMix(id)}
    note={page.belongs && `This belongs to ${page.nameOf(page.belongs)}, and is as hidden.`}
    onundo={maps.canUndo ? () => page.undo() : undefined}
    ondone={stopPainting}
  />
{/snippet}

{#if story.state === "opening" || (story.state === "open" && maps.state === "opening")}
  <p class="unseen" role="status">Opening the map…</p>
{:else if story.state !== "open" || !maps.settings}
  <div class="closed">
    {#if story.state === "newer"}
      <Notice look="warning" title="This {what} needs a newer page">
        It was changed with a newer version of InnKeeper. Reload the page to open it.
      </Notice>
    {:else if story.state === "gone"}
      <Notice title="This {what} is gone">It was deleted, perhaps on another device.</Notice>
    {:else}
      <Notice look="problem" title="This {what} cannot be opened">
        Reload the page to try again. If it was made on another device, it may not have arrived yet.
      </Notice>
    {/if}
    <div>
      <Button look="main" href={isScene ? address.collection : address.start}>{isScene ? "Yours" : "Your stories"}</Button>
    </div>
  </div>
{:else}
  <div class="page">
    <header>
      <div class="way">
        {#if drafting.outer}<WayBack label={drafting.outer.name} onclick={() => visit(drafting.outer!.id)} />
        {:else if maps.changing}<WayBack label={title} onclick={finish} />
        {:else if outer}<WayBack label={outer.name} onclick={() => visit(outer.id)} />
        {:else}<WayBack label={story.saved?.name || `The ${what}`} href={way} />{/if}
      </div>
      <h1>{drafting.draft && ground.inside ? drafting.nameOf(ground.inside) : maps.changing ? (doing === "add" ? "Add" : "Draw") : title}</h1>
      {#if maps.changing}
        <p>
          {#if drafting.draft}This is what Keeper would change{drafting.others.length ? `, also inside ${listed(drafting.others)}. Tap a place to look inside` : ""}.
          {:else}You are changing this map. {maps.failed ? "It is not saved yet." : "It saves by itself."}{/if}
        </p>
      {:else if maps.settings.on && page.here}
        <p>You are at {page.nameOf(page.here)}</p>
      {/if}
      {#if maps.settings.on}
        <div class="end">
          {#if !others?.guest}
            <IconButton icon="lamp" label="Ask {NAME}" aria-expanded={opener.open} onclick={() => (opener.open = !opener.open)} />
          {/if}
          <IconButton
            icon="more"
            label="Settings of the map"
            aria-haspopup="dialog"
            onclick={() => (settings = true)}
          />
        </div>
      {/if}
    </header>
    <div class="notices">
      {#if !others?.guest}<SyncNotice {data} {problem} />{/if}
      {#if maps.failed}
        <Notice look="problem" title="Your last change is only on this page">
          <p>Your browser did not let InnKeeper keep it. Do not close the page yet.</p>
          <Button small onclick={() => maps.flush()}>Try again</Button>
        </Notice>
      {/if}
      {#if maps.state === "newer"}
        <Notice look="warning" title="The map needs a newer page">
          It was changed with a newer version of InnKeeper. You can look at it here. Reload the page
          to change it.
        </Notice>
      {:else if maps.state === "damaged"}
        <Notice look="warning" title="One of the maps does not open any more">
          You can look at the others. Nothing can be changed, so that nothing more is lost.
        </Notice>
      {/if}
      {#if ground.cut}
        <Notice title="There is more on this map than can be drawn">
          Some of what is painted shows only as a box, or some doors are missing. Nothing is
          lost{maps.canChange ? ", and you can still change everything" : ""}.
        </Notice>
      {/if}
    </div>

    {#if !maps.settings.on}
      <div class="none">
        {#if others?.guest}
          <Empty icon="place" title="This story has no map." line="Whoever began the story can turn it on." />
        {:else}
          <Empty icon="place" title="This story has no map." line="It was turned off. Nothing on it is lost.">
            <Button look="main" onclick={() => page.turn(true)}>Turn the map on</Button>
          </Empty>
        {/if}
      </div>
    {:else if !ground.spots.length && !maps.changing && !maps.atlas.maps.length}
      <div class="none">
        <Empty
          icon="place"
          title="No place is known yet."
          line={isScene
            ? "Stories from this scene begin with the map that you make here."
            : `The map draws itself as the story goes from place to place.${others?.guest ? "" : " You can also begin it yourself."}`}
        >
          {#if maps.canChange}<Button look="main" icon="edit" onclick={() => begin("add")}>Begin the map</Button>{/if}
          {#if !others?.guest}<Button href={isScene ? way : address.write(id)}>Add a place to the {what}</Button>{/if}
        </Empty>
        <p class="knows">{subtitle}</p>
      </div>
    {:else}
      <div class="hold">
        {#key ground.map}
          <GroundMap
            ground={{ ...ground, floors }}
            {...drawing}
            {places}
            {people}
            unplayed={isScene}
            own={maps.atlas.own}
            pictures={page.addresses}
            list={view === "list"}
            editing={maps.changing && !drafting.draft}
            proposed={drafting.proposed}
            brush={painting && !moving && !isPicture ? brush : undefined}
            bind:open
            bind:floor={() => drafting.floor, (floor) => (drafting.floor = floor)}
            bind:picked={() => page.picked, pick}
            onmove={(item, to, isPast) => page.move(item, to, isPast)}
            onsize={(shape, wide, high) => page.stretch(shape, wide, high)}
            onpaint={(points, width, stroke) => page.paint(points, width, brush, stroke)}
            ondrop={(key) => maps.drop(key)}
            onfloor={(where) => page.addFloor(where)}
            onopen={(place) => visit(drafting.mapIn(place.id as Place)?.map ?? ground.map)}
            onmake={maps.canChange ? (place) => enter(place.id as Place) : undefined}
            onkeep={maps.canChange && !drafting.draft ? makePiece : undefined}
            {homes}
            onhome={maps.canChange && !maps.changing && !isScene ? (person) => (settling = person) : undefined}
            ongo={isScene || maps.changing || (others?.guest && !ongo)
              ? undefined
              : ({ name, id: place }) => {
                  if (ongo) return ongo(name, place);
                  journey.begin(id, name);
                  location.hash = address.play(id);
                }}
            onwrite={others?.guest ? undefined : (place) => (location.hash = writeAt(place.id))}
          >
            {#snippet beside(id)}
              {const offered = $derived(actions(id))}
              {#if offered.length}<MapActions name={nameOf(id)} actions={offered} />{/if}
            {/snippet}
          </GroundMap>
        {/key}
        {#if isBlank}
          <p class="blank" role="status">
            <b>Nothing is on this map yet.</b>
            {doing === "add"
              ? `Tap ${offers[0] === "room" ? "Room" : "Place"} for the first one`
              : page.isInside
                ? "Tap Room for the first one"
                : "Tap Shape to paint the ground"}, or say what the map should show.
          </p>
        {/if}
      </div>
      <div class="tools asks">
        <MapKeeper
          {drafting}
          asking={maps.changing && !painting && !isPicture}
          onchange={(words) => (sayAgain = { words })}
        />
      </div>
      {#if drafting.draft}
        <!-- Nothing else changes the map until somebody decides. -->
      {:else if maps.changing && page.joining}
        <div class="guess" role="group" aria-label="A new way">
          <span role="status">Where does the way from {page.nameOf(page.joining)} lead?</span>
          <Button small onclick={() => (page.joining = undefined)}>Cancel</Button>
        </div>
      {:else if maps.changing}
        <div class="tools">
          {#key sayAgain}
            <MapBar
              {offers}
              using={painting}
              onuse={use}
              onadd={add}
              onundo={maps.canUndo ? () => page.undo() : undefined}
              ondone={finish}
              onsay={say}
              goes={talk?.choice && `This goes to ${talk.choice.name} at ${talk.choice.service}, with what you know of the map.`}
              asking={talk?.busy}
              {ideas}
              saying={sayAgain?.words}
              children={painting && !isPicture ? painter : undefined}
            />
          {/key}
        </div>
      {:else}
        {#if page.guessed && maps.canChange && view === "map" && !open}
          <div class="guess" role="group" aria-label="The look of this map">
            <span>Does “{themes[themeCalled(page.guessed)].name}” suit this map?</span>
            <span>
              <Button small onclick={() => (settings = true)}>Pick another look</Button>
              <Button
                small
                onclick={() =>
                  page.setTheme({ from: page.guessed!, name: "", colours: [], forms: [] })}
                >Yes</Button
              >
            </span>
          </div>
        {/if}
        <div class="tools">
          <MapTools
            label="What to do with the map"
            tools={[
              { icon: isScene ? "map" : "way", label: isScene ? "Map" : "Go", on: view === "map", go: () => (view = "map") },
              { icon: isScene ? "list" : "eye", label: isScene ? "List" : "Who is where", on: view === "list", go: () => (view = "list") },
              ...(maps.canChange
                ? [
                    { icon: "edit" as const, label: "Draw", go: () => begin("draw") },
                    { icon: "add" as const, label: "Add", go: () => begin("add") },
                  ]
                : []),
            ]}
          />
          <p class="knows">{subtitle}</p>
        </div>
      {/if}
    {/if}
  </div>

  <MapSettings {data} {page} bind:open={settings} bind:view />
  <Things
    bind:open={choosing}
    {ground}
    {theme}
    inside={page.isInside}
    onthing={({ thing, form }) => page.addThing(thing, form)}
    onbrush={isPicture || page.isInside ? undefined : () => paint("thing")}
    onsign={(sign) => page.addMarker(sign)}
    made={page.made}
    pictures={page.addresses}
    onownsign={(own) => page.addOwnMarker(own)}
    elsewhere={page.elsewhere}
    onshow={(theirs) => page.showElsewhere(theirs)}
    oncopy={(theirs, as) => page.copyFrom(theirs, as)}
    onmake={(as) =>
      make(
        as === "sign"
          ? { id: crypto.randomUUID(), name: freshName("My picture", page.made), work: { picture: {} }, isKept: false, where: as }
          : undefined,
      )}
    onchange={(own) => make(again(own, "picture" in own.made ? page.addresses[own.made.picture] : undefined))}
  />
  {#if owning}
    <Own
      bind:making
      {direct}
      {theme}
      own={page.made}
      onkeep={keepOwn}
      onforget={forgetOwn}
      onclose={() => (owning = false)}
    />
  {/if}
  {#if looking && page.picked && !("laid" in page.picked)}
    {#key idOf(page.picked)}
      {const place = "place" in page.picked ? page.picked.place : undefined}
      <ItemLook
        {page}
        item={page.picked}
        {theme}
        src={place && pictures.get(page.pictureOf(place))}
        written={place?.startsWith("piece:") ? writeAt(place) : undefined}
        onkeep={() => place && void makePiece({ id: place, name: page.nameOf(place) })}
        onmake={make}
        onclose={() => (looking = false)}
      />
    {/key}
  {/if}
  {#if settling}
    <UsualPlace {page} person={settling} onclose={() => (settling = undefined)} />
  {/if}
  <Dialog title="Keep what Keeper drew first?" bind:open={() => entering !== undefined, () => (entering = undefined)}>
    <p>Rooms can be added once the map is kept. What is ticked goes on the map, and Undo takes it back.</p>
    {#snippet actions()}
      <Button onclick={() => (entering = undefined)}>Stay</Button>
      <Button look="main" icon="done" onclick={keepAndEnter}>Keep it and go on</Button>
    {/snippet}
  </Dialog>
  <Dialog
    title="What is it called?"
    open={naming !== undefined}
    onclose={() => (naming = undefined)}
  >
    <form
      id="{id}-name"
      onsubmit={(event) => {
        event.preventDefault();
        if (naming && name.trim()) void page.rename(naming, name);
        naming = undefined;
      }}
    >
      <TextField
        label="Name"
        maxlength={100}
        hint={naming?.startsWith("piece:") ? `It is called that in the whole ${what}.` : undefined}
        bind:value={name}
        onfocus={(event) => event.currentTarget.select()}
      />
    </form>
    {#snippet actions()}
      <Button onclick={() => (naming = undefined)}>Cancel</Button>
      <Button look="main" type="submit" form="{id}-name" disabled={!name.trim()}>Call it that</Button>
    {/snippet}
  </Dialog>
{/if}

<style>
  .page {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  header {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    padding: 4px 16px 10px;
  }
  header > :not(.way, .end) {
    grid-column: 1 / -1;
  }
  .way {
    min-width: 0;
    /* The way back stands above a page that has room at its top. */
    margin: 10px 0 -4px;
  }
  .end {
    display: flex;
    grid-area: 1 / 2;
    gap: 4px;
    margin-right: -8px;
  }
  h1 {
    overflow-wrap: anywhere;
  }
  header p,
  .knows {
    color: var(--mut);
    font-size: 14px;
    line-height: 1.3;
  }
  .knows {
    margin-top: 8px;
    text-align: center;
  }
  .notices {
    display: grid;
    gap: 8px;
    padding: 0 16px;
  }
  .notices:has(> :global(*)) {
    padding-bottom: 10px;
  }
  .hold {
    position: relative;
    flex: 1;
    min-height: 0;
  }
  .blank {
    position: absolute;
    inset: 0 24px;
    display: grid;
    place-content: center;
    gap: 6px;
    color: var(--ink);
    line-height: 1.35;
    text-align: center;
    text-wrap: balance;
    pointer-events: none;
  }
  .blank b {
    font: 600 20px/1.2 var(--head);
  }
  .tools {
    position: relative;
    z-index: 1;
    padding: 8px 12px calc(10px + env(safe-area-inset-bottom));
  }
  .asks {
    padding-block: 0;
  }
  .guess {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 10px;
    width: min(100% - 24px, 460px);
    margin: 0 auto 4px;
    padding: 6px 8px 6px 14px;
    border-radius: var(--r);
    background: var(--panel);
    box-shadow: 0 2px 14px #0003;
    font-size: 15px;
  }
  .guess span:last-child {
    white-space: nowrap;
  }
  .none,
  .closed {
    display: grid;
    gap: 16px;
    max-width: 640px;
    margin: 0 auto;
    padding: 24px 16px;
  }
  .page {
    position: relative;
  }
</style>
