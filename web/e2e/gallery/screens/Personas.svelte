<script lang="ts">
  import Button from "../../../src/ui/Button.svelte";
  import type { Speaker } from "../../../src/ui/cast";
  import Compose from "../../../src/ui/Compose.svelte";
  import Dialog from "../../../src/ui/Dialog.svelte";
  import Portrait from "../../../src/ui/Portrait.svelte";
  import Speech from "../../../src/ui/Speech.svelte";
  import Segments from "../../../src/ui/Segments.svelte";
  import Stage from "../../../src/ui/Stage.svelte";
  import Stamp from "../../../src/ui/Stamp.svelte";
  import type { Accent } from "../../../src/ui/theme";
  import { faces, lantern } from "./data";

  type Way = "by" | "ai" | "gone";
  type Persona = { id: string; name: string; line: string; src: string; accent: Accent; way: Way };
  const ways = [{ value: "by", label: "Stands by" }, { value: "ai", label: "An AI plays" }, { value: "gone", label: "Leaves" }] as const;
  const means: Record<Way, string> = { by: "Is there, sees everything and says nothing.", ai: "Lantern 12B speaks for them until you take over.", gone: "Does not see what happens meanwhile." };

  let mine = $state<Persona[]>([
    { id: "mara", name: "Mara", line: "Came in with the storm.", src: faces.maren.src, accent: "pink", way: "by" },
    { id: "tam", name: "Tam", line: "Carries bags. Hears everything.", src: faces.tam.src, accent: "blue", way: "by" },
    { id: "dario", name: "Dario", line: "Knows every rooftop.", src: faces.tamsin.src, accent: "green", way: "gone" },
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
  const cast = $derived([...others, ...mine.filter((one) => one.id !== playing && one.way !== "gone").map((one): Speaker => ({ id: one.id, name: one.name, accent: one.accent, src: one.src, ...(one.way === "ai" ? { model: "Lantern 12B" } : {}) }))]);
  const line = $derived(said ?? "“And you,” says Ivo, without turning around. “You carried my bags up on the first night, *Tam*. Which door was open?”");
  function play(id: string) { playing = id; choosing = false; if (id === "tam") asked = false; }
</script>

<Stage title={lantern.title} back={{ label: "Your stories", href: "#list" }} src={lantern.src} {cast} lit={said ? undefined : "ivo"} oncall={() => {}}>
  {#snippet stamp()}<Stamp time="Day 3, past midnight" place="The common room" />{/snippet}
  <div class="said">
    <p class="name">{said ? me.name : "Ivo"}</p>
    <Speech text={line} />
  </div>
  {#snippet write()}
    {#if asked && playing !== "tam"}
      <div class="asks" role="status"><Portrait name="Tam" src={faces.tam.src} accent="blue" size="small" /><span><b>Ivo asks Tam</b>, who is also yours.</span><Button small look="main" onclick={() => play("tam")}>Answer as Tam</Button></div>
    {/if}
    <Compose bind:text aside={false} reader="narrator" readers={[]} onanyone={() => {}} onhelper={() => {}} helper="Keeper" onsend={() => { said = text; text = ""; asked = false; }} ontalk={() => {}} narrator={{ name: "Narrator", next: false, onclick: () => {} }} turns={{ label: "Order: Natural", onclick: () => {} }} playing={{ name: me.name, src: me.src, accent: me.accent, onclick: () => (choosing = true) }} />
  {/snippet}
</Stage>

<Dialog bind:open={choosing} title="Who you play">
  <p class="mut">Tap one to play them. For the others, choose what they do meanwhile. No AI ever speaks for the one you play.</p>
  <ul>
    {#each mine as one (one.id)}
      <li class={{ now: one.id === playing }}>
        <button type="button" class="who" onclick={() => play(one.id)}><Portrait {...one} /><span><b>{one.name}</b><small>{one.id === playing ? "You are playing them" : one.line}</small></span></button>
        {#if one.id !== playing}
          <div class="way"><Segments label="What {one.name} does meanwhile" options={ways} bind:value={one.way} /><p class="mut">{means[one.way]}</p></div>
        {/if}
      </li>
    {/each}
  </ul>
  <Button icon="add">Bring in another of yours</Button>
</Dialog>

<style>
  .said { width: min(820px, 100% - 44px); max-height: 40%; margin: 0 auto; padding: 14px 20px 16px; overflow-y: auto; border-radius: 9px; background: var(--glass); font-size: 17px; }
  .name { font: 700 22px/1.2 var(--head); color: var(--purple); }
  .asks { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; padding: 6px 10px 6px 8px; border-radius: 8px; background: var(--glass); }
  .asks span { flex: 1; line-height: 1.3; }
  ul { display: grid; gap: 10px; margin: 16px 0; }
  li { padding: 10px; border: 1.5px solid var(--line); border-radius: 8px; }
  .now { border-color: var(--acc); background: var(--panel); }
  .who { display: flex; align-items: center; gap: 14px; width: 100%; text-align: left; }
  .who:hover b { text-decoration: underline 1px; text-underline-offset: 3px; }
  b { font-weight: 700; }
  .who b { font: 700 21px/1.2 var(--head); }
  small { display: block; color: var(--mut); font-size: 14px; }
  .way { margin-top: 10px; }
  .mut { color: var(--mut); font-size: 14px; }
  .way .mut { margin-top: 6px; }
  @media (max-width: 640px) { .said { width: auto; margin: 0 8px; padding: 12px 16px; } }
</style>
