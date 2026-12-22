<script lang="ts">
  import AsksYou from "../../../src/ui/AsksYou.svelte";
  import WhoYouPlay, { type Meanwhile } from "../../../src/ui/WhoYouPlay.svelte";
  import Button from "../../../src/ui/Button.svelte";
  import type { Speaker } from "../../../src/ui/cast";
  import Compose from "../../../src/ui/Compose.svelte";
  import Speech from "../../../src/ui/Speech.svelte";
  import Stage from "../../../src/ui/Stage.svelte";
  import Stamp from "../../../src/ui/Stamp.svelte";
  import type { Accent } from "../../../src/ui/theme";
  import { faces, lantern } from "./data";

  type Persona = { id: string; name: string; line: string; src: string; accent: Accent; meanwhile: Meanwhile; model: string };

  let mine = $state<Persona[]>([
    { id: "mara", name: "Mara", line: "Came in with the storm.", src: faces.maren.src, accent: "pink", meanwhile: "by", model: "Lantern 12B" },
    { id: "tam", name: "Tam", line: "Carries bags. Hears everything.", src: faces.tam.src, accent: "blue", meanwhile: "by", model: "Lantern 12B" },
    { id: "dario", name: "Dario", line: "Knows every rooftop.", src: faces.tamsin.src, accent: "green", meanwhile: "gone", model: "Lantern 12B" },
  ]);
  let playing = $state("mara");
  let choosing = $state(false);
  let text = $state("");
  let said = $state<string>();
  let asked = $state(true);
  const me = $derived(mine.find((one) => one.id === playing)!);
  const others: Speaker[] = [
    { id: "wren", name: "Wren", accent: "orange", src: faces.wren.src, model: "Lantern 12B" },
    { id: "ivo", name: "Ivo", accent: "purple", src: faces.ivo.src, model: "Quill 70B" },
  ];
  const cast = $derived([...others, ...mine.filter((one) => one.id !== playing && one.meanwhile !== "gone").map((one): Speaker => ({ id: one.id, name: one.name, accent: one.accent, src: one.src, ...(one.meanwhile === "ai" ? { model: one.model } : {}) }))]);
  const line = $derived(said ?? "“And you,” says Ivo, without turning around. “You carried my bags up on the first night, *Tam*. Which door was open?”");
  function play(id: string) { playing = id; if (id === "tam") asked = false; }
</script>

<Stage title={lantern.title} back={{ label: "Your stories", href: "#list" }} src={lantern.src} {cast} lit={said ? undefined : "ivo"} oncall={() => {}}>
  {#snippet stamp()}<Stamp time="Day 3, past midnight" place="The common room" />{/snippet}
  <div class="said">
    <p class="name">{said ? me.name : "Ivo"}</p>
    <Speech text={line} />
  </div>
  {#snippet write()}
    {#if asked && playing !== "tam"}
      <AsksYou from="Ivo" to={{ name: "Tam", src: faces.tam.src, accent: "blue" }} onanswer={() => play("tam")} />
    {/if}
    <Compose bind:text aside={false} reader="narrator" readers={[]} onanyone={() => {}} onhelper={() => {}} helper="Keeper" onsend={() => { said = text; text = ""; asked = false; }} ontalk={() => {}} narrator={{ name: "Narrator", next: false, onclick: () => {} }} turns={{ label: "Order: Natural", onclick: () => {} }} playing={{ name: me.name, src: me.src, accent: me.accent, onclick: () => (choosing = true) }} />
  {/snippet}
</Stage>

<WhoYouPlay bind:open={choosing} people={mine} {playing} onplay={play} onmeanwhile={(id, meanwhile) => { for (const one of mine) if (one.id === id) one.meanwhile = meanwhile; }}>
  <Button icon="add">Bring in another of yours</Button>
</WhoYouPlay>

<style>
  .said { width: min(820px, 100% - 44px); max-height: 40%; margin: 0 auto; padding: 14px 20px 16px; overflow-y: auto; border-radius: 9px; background: var(--glass); font-size: 17px; }
  .name { font: 700 22px/1.2 var(--head); color: var(--purple); }
  @media (max-width: 640px) { .said { width: auto; margin: 0 8px; padding: 12px 16px; } }
</style>
