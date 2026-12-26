<script lang="ts">
  import type { Speaker } from "../../../src/ui/cast";
  import Dialog from "../../../src/ui/Dialog.svelte";
  import IconButton from "../../../src/ui/IconButton.svelte";
  import LedgerNews from "../../../src/ui/LedgerNews.svelte";
  import Message from "../../../src/ui/Message.svelte";
  import Stamp from "../../../src/ui/Stamp.svelte";
  import StoryLog from "../../../src/ui/StoryLog.svelte";
  import type { Written } from "../../../src/ui/written";
  import WrittenDown from "../../../src/ui/WrittenDown.svelte";
  import { toast } from "../../../src/ui/toasts.svelte.ts";
  import { faces, lantern } from "./data";
  import { scribed } from "./scribed";
  import Playing from "../Playing.svelte";

  const cast: Speaker[] = [
    { id: "wren", name: "Wren", accent: "orange", src: faces.wren.src, model: "Lantern 12B" },
    { id: "tam", name: "Tam", accent: "blue", src: faces.tam.src, model: "Lantern 12B" },
    { id: "ivo", name: "Ivo", accent: "purple", src: faces.ivo.src, model: "Quill 70B" },
  ];
  let items = $state<Written[]>([
    { id: "l", about: "ledger", icon: "book", title: "Ledger: Wren", text: "Her apron is off, over the back of the chair." },
    ...scribed.slice(0, 3).map(({ at: _, ...one }) => one),
  ]);
  let open = $state(false);
  let text = $state("");
</script>

<Playing title={lantern.title} src={lantern.src} bind:text onsend={() => (text = "")} people={cast.map((who) => ({ who }))} lit="wren" oncall={(id) => toast(`${id} answers next`)}>
  {#snippet stamp()}<Stamp time="Day 3, evening" place="The Lantern Inn" onchange={() => toast("Changed")} />{/snippet}
  {#snippet menu()}<IconButton icon="memory" label="What is remembered" onclick={() => (location.hash = "scribe-history")} /><IconButton icon="settings" label="Turns and settings" onclick={() => toast("Settings")} />{/snippet}
  <StoryLog items={["Wren hangs her apron over the back of the chair and looks towards the river. There is still smoke where the bridge was. “Then it’s the ferry for all of us,” she says. “And Tam, let me see that hand.”"]} key={() => "wren"}>
    {#snippet row(text)}<Message who={cast[0]} {text} />{/snippet}
    {#snippet end()}
      <LedgerNews label="Written down" news={["Wren’s apron is off", ...items.slice(1).map(({ title }) => title)]} onopen={() => (open = true)} />
    {/snippet}
  </StoryLog>
</Playing>

<Dialog title="Written down just now" side bind:open>
  <p class="lead">Already done, so there is nothing to answer. You also find it later under “What is remembered”.</p>
  <WrittenDown {items} onundo={(id, undone) => (items = items.map((one) => (one.id === id ? { ...one, undone } : one)))} />
</Dialog>

<style>
  .lead { margin-bottom: 4px; color: var(--mut); font-size: 15px; }
</style>
