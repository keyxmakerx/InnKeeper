<script lang="ts">
  import type { Speaker } from "../../../src/ui/cast";
  import Dialog from "../../../src/ui/Dialog.svelte";
  import GoingTo from "../../../src/ui/GoingTo.svelte";
  import Here from "../../../src/ui/Here.svelte";
  import IconButton from "../../../src/ui/IconButton.svelte";
  import Message from "../../../src/ui/Message.svelte";
  import type { MapPerson, MapPlace } from "../../../src/ui/map";
  import Stamp from "../../../src/ui/Stamp.svelte";
  import StoryMap from "../../../src/ui/StoryMap.svelte";
  import StoryLog from "../../../src/ui/StoryLog.svelte";
  import StoryNote from "../../../src/ui/StoryNote.svelte";
  import { toast } from "../../../src/ui/toasts.svelte.ts";
  import { faces, lantern } from "./data";
  import { themeOf } from "../../../src/ui/map-themes";
  import { start } from "./land";
  import { personas } from "./players";
  import Playing from "../Playing.svelte";

  const all: Speaker[] = [
    { id: "wren", name: "Wren", accent: "orange", src: faces.wren.src, model: "Lantern 12B" },
    { ...personas.tam, model: "Lantern 12B" },
    { id: "ivo", name: "Ivo", accent: "purple", src: faces.ivo.src, model: "Quill 70B" },
  ];
  type Line = { id: string; by?: string; text: string };
  let lines = $state<Line[]>([
    { id: "a", by: "ivo", text: "“Then somebody ought to look at that boat,” says Ivo, and is already reaching for his coat. “I will see you at the harbour. Bring the *key*.”" },
  ]);
  let place = $state("lantern");
  let stage = $state(["wren", "tam"]);
  let leaves = $state(true);
  let arrived = $state<string>();
  let here = $state(false);
  let text = $state("");
  let going = $state.raw<Pick<MapPlace, "id" | "name">>();
  let comes = $state<Record<string, boolean>>({});
  const cast = $derived(all.filter((one) => stage.includes(one.id)));
  const people = $derived<MapPerson[]>([
    { ...personas.mara, place, self: true },
    ...all.map((one): MapPerson => {
      if (stage.includes(one.id)) return { ...one, place };
      if (one.id === "ivo" && place === "lantern") return { ...one, place: "lantern", heading: { to: "harbour", done: 0.45 } };
      return { ...one, place: "lantern", seen: "Day 3, evening" };
    }),
    { id: "ottoline", name: "Ottoline", src: faces.ottoline.src, accent: "teal", place: "market", seen: "Day 2, morning" },
  ]);
  const plain = (one: { name: string }) => one.name.replace(/^The /, "the ");
  const spot = (id: string) => start.places.find((one) => one.id === id)!;
  const near = $derived(start.ways.flatMap(([a, b]) => (a === place ? [b] : b === place ? [a] : [])));
  function go(to: Pick<MapPlace, "id" | "name">) {
    going = to;
    comes = Object.fromEntries(stage.map((id) => [id, true]));
    text = `I go to ${plain(to)}.`;
    here = false;
  }
  function send() {
    lines.push({ id: crypto.randomUUID(), text });
    text = "";
    if (going) {
      place = going.id;
      stage = [...stage.filter((id) => comes[id]), ...(going.id === "harbour" ? ["ivo"] : [])];
      const names = stage.map((id) => all.find((one) => one.id === id)!.name);
      arrived = `You are at ${plain(going)} now${names.length ? `, with ${new Intl.ListFormat("en").format(names)}` : ""}.`;
      leaves = false;
    }
    going = undefined;
  }
</script>

<Playing title={lantern.title} src={lantern.src} bind:text onsend={send} people={cast.map((who) => ({ who }))} lit={lines.at(-1)!.by} oncall={(id) => toast(`${id} answers next`)}>
  {#snippet stamp()}<Stamp time="Day 3, evening" place={start.places.find((one) => one.id === place)!.name} onchange={() => toast("Changed")} onplace={() => (here = true)} />{/snippet}
  {#snippet menu()}<IconButton icon="settings" label="Turns and settings" onclick={() => toast("The story’s settings open here")} />{/snippet}
  <StoryLog items={lines} key={({ id }) => id}>
    {#snippet row({ by, text })}<Message who={all.find((one) => one.id === by)} name="Mara" {text} />{/snippet}
    {#snippet end()}
      {#if leaves}<StoryNote text="Ivo leaves for the harbour." action={{ label: "Not yet", onclick: () => { leaves = false; stage = [...stage, "ivo"]; } }} />
      {:else if arrived}<StoryNote text={arrived} action={{ label: "Leave somebody behind", onclick: () => toast("Tap who stays") }} also={{ label: "That’s wrong", onclick: () => (here = true) }} />{/if}
    {/snippet}
  </StoryLog>
  {#snippet above()}
    {#if going}
      <GoingTo place={plain(going)} people={cast.map((one) => ({ ...one, comes: !!comes[one.id] }))} onchange={(id, yes) => (comes[id] = yes)} onstay={() => { going = undefined; text = ""; }} />
    {/if}
  {/snippet}
</Playing>

<Dialog title="Here" side bind:open={here}>
  <Here here={spot(place)} company={cast} coming={people.filter((one) => one.heading?.to === place)} {people} near={near.map(spot)} onmap={() => (location.hash = "map-drawn")} ongo={go} onwrong={() => toast("Pick the place, or write a new one")}>
    {#snippet map()}<StoryMap {...start} theme={themeOf("country")} {people} peek />{/snippet}
  </Here>
</Dialog>
