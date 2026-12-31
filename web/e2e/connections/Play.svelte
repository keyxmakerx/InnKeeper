<script lang="ts">
  import type { Speaker } from "../../src/ui/cast";
  import Button from "../../src/ui/Button.svelte";
  import Dialog from "../../src/ui/Dialog.svelte";
  import Fold from "../../src/ui/Fold.svelte";
  import Message from "../../src/ui/Message.svelte";
  import Segments from "../../src/ui/Segments.svelte";
  import Stamp from "../../src/ui/Stamp.svelte";
  import StoryLog from "../../src/ui/StoryLog.svelte";
  import Playing from "../gallery/Playing.svelte";
  import Face from "./Face.svelte";
  import { by, scene, title, type Town } from "./town.svelte";
  let { town, onpicture, onvisit }: { town: Town; onpicture: (id: string) => void; onvisit: (id: string) => void } = $props();
  const cast: Speaker[] = ["vera", "tobias", "ines"].map((id) => { const { name, accent, src } = by(id); return { id, name, accent, src }; });
  const narrator: Speaker = { id: "narrator", name: "Narrator", narrator: true };
  const lines = [
    { id: "1", by: "narrator", text: "Rain on the glass, and the lamp turning above it. Three people in a kitchen made for one." },
    { id: "2", by: "tobias", text: "“You’ve painted,” he says, and looks at the wall instead of at Ines." },
    { id: "3", by: "ines", text: "“She has. It was me who picked the colour.” She moves her cup to make room for his." },
    { id: "4", by: "vera", text: "“Sit down, both of you. It’s only soup.”" },
  ];
  let text = $state("");
  let open = $state(false);
  let who = $state("tobias");
  let called = $state<string>();
  let playing: { leave: () => void };
  const one = $derived(by(who));
  const here = ["vera", "tobias", "ines"];
  const homes = $derived(town.of(one.id).filter(({ to }) => by(to).place));
  const others = $derived(town.of(one.id).filter(({ to }) => !by(to).place && !by(to).thing && !town.hidden(town.side(one.id, to))));
  const present = $derived(others.filter(({ to }) => here.includes(to)));
  const away = $derived(others.filter(({ to }) => !here.includes(to)));
</script>
{#snippet each(list: typeof others)}<ul>{#each list as t (t.id)}<li><Face one={by(t.to)} /><p><b>{by(t.to).name}, {t.what}</b>{t.line}</p></li>{/each}</ul>{/snippet}
<Playing bind:this={playing} {called} {title} src={scene} bind:text onsend={() => (text = "")} people={cast.map((who) => ({ who, doing: { vera: "At the stove", tobias: "Still in his coat", ines: "At the table" }[who.id] }))} lit="vera" oncall={(id) => (called = called === id ? undefined : id)}>
  {#snippet more()}<Button icon="branch" onclick={() => { playing.leave(); open = true; }}>Who they are to each other</Button>{/snippet}
  {#snippet stamp()}<Stamp time="Evening, 19:40" place="The lighthouse" />{/snippet}
  <StoryLog items={lines} key={(line) => line.id}>
    {#snippet row(line)}<Message who={[...cast, narrator].find(({ id }) => id === line.by)} name="Sam" text={line.text} />{/snippet}
  </StoryLog>
</Playing>
<Dialog title="Who they are to each other" side bind:open>
  <!-- In a box of its own, or a low window squeezes it to nothing. -->
  <div><Segments label="Whose" options={here.map((value) => ({ value, label: by(value).short }))} bind:value={who} /></div>
  <p class="mut">{one.line}</p>
  {@render each(homes)}
  {#if present.length}<h3>Here now</h3>{@render each(present)}{/if}
  {#if away.length}<Fold title="Not here" count={away.length}>{@render each(away)}</Fold>{/if}
  <div class="told"><h3>What goes along with the next reply</h3><p>Only where {one.short} lives and the lines under “Here now”. The rest waits until somebody is named.</p></div>
  <div class="do"><Button look="main" icon="branch" onclick={() => { open = false; onpicture(one.id); }}>See the mind map</Button><Button onclick={() => { open = false; onvisit(one.id); }}>Open page</Button></div>
</Dialog>
<style>
  ul { display: grid; gap: 12px; margin: 0; padding: 0; list-style: none; }
  li { display: flex; gap: 12px; font-size: 15px; line-height: 1.38; }
  li b { display: block; font: 700 17px/1.25 var(--head); }
  h3 { font: 700 15px/1.3 var(--ui); }
  .mut, .told p { color: var(--mut); font-size: 15px; }
  .told { padding-top: 12px; border-top: 1px solid var(--line); }
  .do { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
