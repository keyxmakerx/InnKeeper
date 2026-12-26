<script lang="ts">
  import { untrack } from "svelte";
  import Button from "../../src/ui/Button.svelte";
  import { outside, type Speaker } from "../../src/ui/cast";
  import Dialog from "../../src/ui/Dialog.svelte";
  import IconButton from "../../src/ui/IconButton.svelte";
  import { type LedgerLine, lineNames, wears } from "../../src/ui/ledger";
  import Ledger from "../../src/ui/Ledger.svelte";
  import LedgerNews from "../../src/ui/LedgerNews.svelte";
  import MarkPicker from "../../src/ui/MarkPicker.svelte";
  import Message from "../../src/ui/Message.svelte";
  import NextUp from "../../src/ui/NextUp.svelte";
  import Stamp from "../../src/ui/Stamp.svelte";
  import StoryLog from "../../src/ui/StoryLog.svelte";
  import StoryNote from "../../src/ui/StoryNote.svelte";
  import Switch from "../../src/ui/Switch.svelte";
  import TalkSettings from "../../src/ui/TalkSettings.svelte";
  import { toast } from "../../src/ui/toasts.svelte.ts";
  import TurnOrder, { type Turns } from "../../src/ui/TurnOrder.svelte";
  import inn from "./art/inn.webp";
  import ivo from "./art/ivo.webp";
  import wren from "./art/wren.webp";
  import { art } from "./faces";
  import { changes, pages as pagesOf } from "./pages";
  import Playing from "./Playing.svelte";

  type Line = {
    id: string;
    /** Nobody means the person. */
    by?: string;
    texts: string[];
    at: number;
    /** Who else reads what is said out of character. */
    aside?: string;
    event?: string;
    note?: boolean;
    mark?: string;
  };

  type Props = {
    long?: boolean;
    /** How many are in the scene. */
    size?: number;
    onhelper: () => void;
  };

  let { long = false, size = 4, onhelper }: Props = $props();

  const cast: Speaker[] = [
    { id: "wren", name: "Wren", accent: "orange", src: wren, model: "Lantern 12B" },
    { id: "ivo", name: "Ivo", accent: "purple", src: ivo, model: "Quill 70B" },
    { id: "ottoline", name: "Ottoline", accent: "teal", src: art.ottoline, model: "Harbour Large" },
    { id: "tam", name: "Tam", accent: "blue", src: art.tam, model: "Lantern 12B" },
    { id: "sefa", name: "Sefa", accent: "purple", src: art.sefa, model: "Quill 70B" },
    { id: "halden", name: "Halden", accent: "blue", src: art.halden, model: "Harbour Large" },
    { id: "brannoc", name: "Brannoc", accent: "red", src: art.brannoc, model: "Lantern 12B" },
    { id: "rook", name: "Captain Rook", accent: "teal", src: art.rook, model: "Quill 70B" },
    { id: "ilse", name: "Ilse", accent: "green", src: art.ilse, model: "Lantern 12B" },
    { id: "grum", name: "Grum", accent: "green", src: art.grum, model: "Lantern 12B" },
    { id: "corin", name: "Corin", accent: "orange", src: art.corin, model: "Harbour Large" },
    { id: "maren", name: "Maren", accent: "pink", src: art.maren, model: "Quill 70B" },
  ];
  const narrator: Speaker = { id: "narrator", name: "Narrator", narrator: true, model: "Harbour Large" };
  const everyone = $derived(cast.slice(0, size));
  const speaker = (id?: string) => [...everyone, narrator, outside("Quill 70B")].find((one) => one.id === id);

  const start: Line[] = [
    { id: "a", by: "narrator", at: 1, event: "The Storm Breaks", texts: ["The storm has been at the shutters since dusk. Somewhere above, the fourth step creaks, though nobody is on it."] },
    { id: "b", by: "wren", at: 1, texts: ["She does not look up from the ledger. “You’re letting the snow in, and it hasn’t *paid*.”"] },
    { id: "c", at: 1, aside: "narrator", texts: ["Can we slow down a little here? I like the mood."] },
    { id: "d", by: "outside", at: 1, aside: "narrator", texts: ["Of course. Nobody touches the stairs until you do. The notes are at https://notes.example/stairs."] },
    { id: "e", at: 1, mark: "arrival", texts: ["I knock the snow off my coat. “Is there a room left?”"] },
    { id: "f", by: "tam", at: 1, note: true, texts: ["Tam came in from the stable."] },
    { id: "g", by: "ivo", at: 2, texts: ["“No,” says Ivo.", "Ivo’s smile arrives a moment before the rest of him. “There is always *one*. That is rather the trouble with it.”\n\nHe turns a glass on the bar, and upstairs, quite distinctly, a door unlocks."] },
  ];
  let lines = $state<Line[]>(
    untrack(() => long)
      ? Array.from({ length: 10_000 }, (_, index) => ({
          ...start[[0, 1, 4, 6][index % 4]!]!,
          id: `m${index + 1}`,
          texts: [`Message ${index + 1}. ${"The snow keeps its own time. ".repeat((index % 5) + 1)}`],
          at: 1,
        }))
      : start,
  );

  let playing: Playing;
  let text = $state("");
  let aside = $state(false);
  let reader = $state("narrator");
  /** Who was asked to go next. */
  let called = $state<string>();
  /** The message that was tapped. */
  let picked = $state<string>();
  /** They talk among themselves. Here nobody ever does more than being about to. */
  let talk = $state<{ paused: boolean }>();
  let mine = $state(false);
  const held = $derived(!!talk && (talk.paused || mine));
  let settings = $state(false);
  let stamped = $state(true);
  let stamp = $state({ time: "Day 3, past midnight", place: "The common room" });
  let turns = $state<Turns>("natural");
  let order = $state(untrack(() => cast.slice(0, size).map(({ id }) => id)));
  let replies = $state(3);
  let pause = $state(3);
  let most = $state(30);

  /** Whose page is open, and what the Ledger took from the last round. */
  let ledger = $state(false);
  let whose = $state<string>();
  let news = $state<string[]>([]);
  const away: Speaker = { id: "pell", name: "Pell", accent: "green" };
  let pages = $state.raw(untrack(() => pagesOf(everyone, size < 5 ? [away, cast[5]!] : [away], stamp.place)));
  const people = $derived(
    everyone.map((who) => {
      const open = pages.find((page) => page.who.id === who.id)!.lines.filter(({ secret }) => !secret);
      const doing = open.find(({ name }) => name === lineNames.doing);
      const worn = open.flatMap((line) => ("pieces" in line ? line.pieces.filter(({ secret }) => !secret) : []));
      return { who, doing: doing && "text" in doing ? doing.text : undefined, wears: wears(worn) };
    }),
  );
  /** What is marked is new since the person last looked. */
  const looked = () => {
    news = [];
    pages = pages.map((page) => ({
      ...page,
      lines: page.lines.map((line) => ({ ...line, fresh: undefined, was: undefined, ...("pieces" in line ? { pieces: line.pieces.map((one) => ({ ...one, fresh: undefined })) } : {}) })),
    }));
  };
  function correct(who: string, line: LedgerLine) {
    pages = pages.map((page) =>
      page.who.id !== who ? page : { ...page, lines: page.lines.some(({ id }) => id === line.id) ? page.lines.map((one) => (one.id === line.id ? line : one)) : [...page.lines, line] },
    );
  }
  function drop(who: string, line: LedgerLine) {
    const was = pages;
    pages = pages.map((page) => (page.who.id !== who ? page : { ...page, lines: page.lines.filter(({ id }) => id !== line.id), removed: [...(page.removed ?? []), line.name] }));
    toast(`${line.name} is removed`, () => (pages = was));
  }
  const allow = (who: string, name: string) =>
    (pages = pages.map((page) => (page.who.id !== who ? page : { ...page, removed: page.removed?.filter((one) => one !== name) })));
  function openLedger(at?: string) {
    playing.leave();
    whose = at;
    ledger = true;
  }

  const reasons = [
    { value: "promise", label: "A promise" },
    { value: "secret", label: "A secret came out" },
    { value: "hurt", label: "Someone was hurt" },
    { value: "arrival", label: "Someone arrived" },
  ];
  const marked = ({ mark }: Line) => {
    const why = reasons.find((one) => one.value === mark)?.label.toLowerCase();
    return mark === undefined ? undefined : `Worth remembering${why ? `: ${why}` : ""}`;
  };
  const newest = $derived(lines.findLast((line) => line.by && !line.note));
  const saying = (line: Line) => line.texts[line.at - 1]!;
  const reads = (aside: string) => (aside === "everyone" ? "everyone in the scene reads it" : "the narrator reads it too");
  const copy = () => toast("Copied");

  function send() {
    const to = aside ? reader : undefined;
    lines.push({ id: crypto.randomUUID(), at: 1, texts: [text.trim()], aside: to });
    text = "";
    if (to) {
      lines.push({ id: crypto.randomUUID(), by: "outside", at: 1, texts: ["Of course, we can take it slower. Should Ottoline stay in this scene?"], aside: to });
    } else {
      for (const { who, line } of changes) correct(who, line);
      news = changes.map(({ news }) => news);
    }
  }
  const call = (id: string) => (called = called === id ? undefined : id);
  const next = $derived(speaker(called ?? "wren")!);
</script>

{#snippet place()}<Stamp {...stamp} onchange={(changed) => (stamp = changed)} />{/snippet}

<Playing
  bind:this={playing}
  title="The Last Room at the Lantern"
  src={inn}
  bind:text
  bind:aside
  bind:reader
  onsend={send}
  {people}
  lit={newest?.by}
  {called}
  oncall={call}
  stamp={stamped ? place : undefined}
  answers={{
    next: talk ? undefined : speaker(called)?.name,
    onanyone: () => (called = undefined),
    readers: [
      { value: "narrator", label: "The narrator" },
      { value: "everyone", label: "Everyone" },
    ],
    talk: talk && { at: 2, paused: held, busy: false },
    mine: { next: mine, onclick: () => (mine = true) },
    narrator: { name: "the narrator", next: called === "narrator", onclick: () => call("narrator") },
    suggest: { label: "Suggest a message", onclick: () => (text = "I take the key and head for the stairs.") },
  }}
  bar={{
    play: {
      state: talk ? (held ? "held" : "going") : "ready",
      onclick: () => {
        talk = { paused: !!talk && !held };
        mine = false;
      },
    },
  }}
>
  {#snippet menu()}
    <IconButton icon="lamp" label="Ask Keeper" onclick={onhelper} />
    <IconButton icon="settings" label="Turns and settings" aria-haspopup="dialog" onclick={() => (settings = true)} />
  {/snippet}
  {#snippet more()}<Button small icon="book" aria-haspopup="dialog" onclick={() => openLedger()}>Ledger</Button>{/snippet}
  <StoryLog items={lines} key={(line) => line.id}>
    {#snippet top()}
      <StoryNote text="80 earlier messages are kept as memory." action={{ label: "Look", onclick: copy }} />
    {/snippet}
    {#snippet row(line)}
      {#if line.note}
        <StoryNote text={saying(line)} action={{ label: "Not now", onclick: copy }} />
      {:else}
        <Message
          who={speaker(line.by)}
          text={saying(line)}
          event={line.event}
          mark={marked(line)}
          aside={line.aside === undefined ? undefined : { readers: reads(line.aside) }}
          active={line.id === (picked ?? newest?.id)}
          onpick={() => (picked = line.id)}
          onmodel={() => toast("The model picker opens here")}
          versions={{ at: line.at, count: line.texts.length }}
          onversion={(version) => (line.at = version)}
          onedit={(changed) => (line.texts[line.at - 1] = changed)}
          oncopy={copy}
        >
          {#snippet tools()}<MarkPicker reason={line.mark} {reasons} onchange={(mark) => (line.mark = mark)} />{/snippet}
        </Message>
      {/if}
    {/snippet}
    {#snippet end()}
      {#if news.length}<LedgerNews {news} onopen={() => openLedger(changes[0]!.who)} />{/if}
      {#if talk}
        <NextUp who={next} seconds={pause} held={text !== ""} paused={talk.paused} yours={mine} onundo={called ? () => (called = undefined) : undefined} />
      {/if}
    {/snippet}
  </StoryLog>
</Playing>

<Dialog title="Turns and settings" side bind:open={settings}>
  <TurnOrder {turns} onturns={(to) => (turns = to)} order={order.map((id) => speaker(id)!)} onorder={(ids) => (order = ids)} />
  <TalkSettings bind:replies bind:pause bind:most />
  <Switch label="Show time and place" bind:checked={stamped} />
</Dialog>

<Dialog title="Ledger" wide bind:open={ledger} onclose={looked}>
  <Ledger {pages} bind:open={whose} onchange={correct} onremove={drop} onallow={allow} />
</Dialog>
