<script lang="ts">
  import AsksYou from "../../../src/ui/AsksYou.svelte";
  import WhoYouPlay, { type Meanwhile } from "../../../src/ui/WhoYouPlay.svelte";
  import Button from "../../../src/ui/Button.svelte";
  import type { Speaker } from "../../../src/ui/cast";
  import Message from "../../../src/ui/Message.svelte";
  import Stamp from "../../../src/ui/Stamp.svelte";
  import StoryLog from "../../../src/ui/StoryLog.svelte";
  import type { Accent } from "../../../src/ui/theme";
  import { faces, lantern } from "./data";
  import Playing from "../Playing.svelte";

  type Persona = { id: string; name: string; line: string; src: string; accent: Accent; meanwhile: Meanwhile; model: string };

  let mine = $state<Persona[]>([
    { id: "mara", name: "Mara", line: "Came in with the storm.", src: faces.maren.src, accent: "pink", meanwhile: "by", model: "Lantern 12B" },
    { id: "tam", name: "Tam", line: "Carries bags. Hears everything.", src: faces.tam.src, accent: "blue", meanwhile: "by", model: "Lantern 12B" },
    { id: "dario", name: "Dario", line: "Knows every rooftop.", src: faces.tamsin.src, accent: "green", meanwhile: "gone", model: "Lantern 12B" },
  ]);
  let playing = $state("mara");
  let choosing = $state(false);
  let text = $state("");
  let lines = $state<{ id: string; by?: string; name?: string; text: string }[]>([
    { id: "a", by: "ivo", text: "“And you,” says Ivo, without turning around. “You carried my bags up on the first night, *Tam*. Which door was open?”" },
  ]);
  let asked = $state(true);
  const me = $derived(mine.find((one) => one.id === playing)!);
  const others: Speaker[] = [
    { id: "wren", name: "Wren", accent: "orange", src: faces.wren.src, model: "Lantern 12B" },
    { id: "ivo", name: "Ivo", accent: "purple", src: faces.ivo.src, model: "Quill 70B" },
  ];
  const cast = $derived([...others, ...mine.filter((one) => one.id !== playing && one.meanwhile !== "gone").map((one): Speaker => ({ id: one.id, name: one.name, accent: one.accent, src: one.src, ...(one.meanwhile === "ai" ? { model: one.model } : {}) }))]);
  function play(id: string) { playing = id; if (id === "tam") asked = false; }
</script>

<Playing
  title={lantern.title}
  src={lantern.src}
  bind:text
  onsend={() => { lines.push({ id: crypto.randomUUID(), name: me.name, text }); text = ""; asked = false; }}
  people={cast.map((who) => ({ who }))}
  lit={lines.at(-1)!.by}
  oncall={() => {}}
  answers={{ playing: { name: me.name, src: me.src, accent: me.accent, onclick: () => (choosing = true) } }}
>
  {#snippet stamp()}<Stamp time="Day 3, past midnight" place="The common room" />{/snippet}
  <StoryLog items={lines} key={({ id }) => id}>
    {#snippet row({ by, name, text })}<Message who={others.find((one) => one.id === by)} {name} {text} />{/snippet}
  </StoryLog>
  {#snippet above()}
    {#if asked && playing !== "tam"}
      <AsksYou from="Ivo" to={{ name: "Tam", src: faces.tam.src, accent: "blue" }} onanswer={() => play("tam")} />
    {/if}
  {/snippet}
</Playing>

<WhoYouPlay bind:open={choosing} people={mine} {playing} onplay={play} onmeanwhile={(id, meanwhile) => { for (const one of mine) if (one.id === id) one.meanwhile = meanwhile; }}>
  <Button icon="add">Bring in another of yours</Button>
</WhoYouPlay>
