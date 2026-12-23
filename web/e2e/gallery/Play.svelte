<script lang="ts">
  import { untrack } from "svelte";
  import { outside, type Speaker } from "../../src/ui/cast";
  import Compose from "../../src/ui/Compose.svelte";
  import Dialog from "../../src/ui/Dialog.svelte";
  import type { LedgerLine } from "../../src/ui/ledger";
  import Ledger from "../../src/ui/Ledger.svelte";
  import LedgerNews from "../../src/ui/LedgerNews.svelte";
  import IconButton from "../../src/ui/IconButton.svelte";
  import Ideas from "../../src/ui/Ideas.svelte";
  import MarkPicker from "../../src/ui/MarkPicker.svelte";
  import Message from "../../src/ui/Message.svelte";
  import NextUp from "../../src/ui/NextUp.svelte";
  import ReadBack from "../../src/ui/ReadBack.svelte";
  import Rewrite, { type Length } from "../../src/ui/Rewrite.svelte";
  import Said from "../../src/ui/Said.svelte";
  import Select from "../../src/ui/Select.svelte";
  import Stage from "../../src/ui/Stage.svelte";
  import Stamp from "../../src/ui/Stamp.svelte";
  import StoryLog from "../../src/ui/StoryLog.svelte";
  import StoryNote from "../../src/ui/StoryNote.svelte";
  import Switch from "../../src/ui/Switch.svelte";
  import TalkSettings from "../../src/ui/TalkSettings.svelte";
  import TurnOrder, { orderNames, type Turns } from "../../src/ui/TurnOrder.svelte";
  import WholeCast from "../../src/ui/WholeCast.svelte";
  import { toast } from "../../src/ui/toasts.svelte.ts";
  import inn from "./art/inn.webp";
  import ivo from "./art/ivo.webp";
  import { art } from "./faces";
  import { pages as pagesOf, rounds } from "./pages";
  import wren from "./art/wren.webp";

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
    /** The newest reply ran into the limit. */
    cut?: boolean;
    /** The first AI that is asked is slow, and then fails. */
    fails?: boolean;
    onhelper: () => void;
  };

  let { long = false, size = 4, cut = false, fails = false, onhelper }: Props = $props();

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
  const crowd: Speaker[] = Array.from({ length: 20 }, (_, index) => ({
    id: `guest-${index + 1}`,
    name: `Guest ${index + 1}`,
    accent: "gray",
    model: "Lantern 12B",
  }));
  const everyone = $derived(long ? [...cast.slice(0, 4), ...crowd] : cast.slice(0, size));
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

  let reading = $state(false);
  let text = $state("");
  let aside = $state(false);
  let readers = $state("narrator");
  let next = $state<string>();
  let picked = $state<string>();
  let where = $state<string>();
  let busy = $state<string>();
  let menu = $state(false);
  let everybody = $state(false);
  let stamped = $state(true);
  let hidden = $state(false);
  let stamp = $state({ time: "Day 3, past midnight", place: "The common room" });
  let timer: ReturnType<typeof setInterval> | undefined;
  let replies = $state(3);
  let pause = $state(3);
  /** A stretch of replies, and whether it was asked for with "Let them talk". */
  let run = $state<{ of: number; ids: string[]; asked: boolean; round: string[] }>();
  /** Held by the button, until they go on. */
  let paused = $state(false);
  /** The person asked for the next turn. */
  let mine = $state(false);
  let turns = $state<Turns>("natural");
  let order = $state(untrack(() => cast.slice(0, size).map(({ id }) => id)));
  let most = $state(30);
  let soon = $state<string>();
  let ended = $state<{ why: string; ids: string[]; on?: boolean; retry?: boolean }>();

  /** Whether the Ledger is kept, whose page is open, and what it took from the last round. */
  let keeping = $state(true);
  let ledger = $state(false);
  const held = $derived(menu || everybody || ledger);
  let whose = $state<string>();
  let news = $state<string[]>([]);
  /** Whom the first of the news is about. */
  let toldOf: string | undefined;
  const away: Speaker = { id: "pell", name: "Pell", accent: "green" };
  let pages = $state.raw(untrack(() => pagesOf(everyone, size < 5 ? [away, cast[5]!] : [away], stamp.place)));
  let before = untrack(() => pages);
  let round = 0;
  /** What is marked is new since the person last looked. */
  const looked = () => {
    pages = pages.map((page) => ({
      ...page,
      lines: page.lines.map((line) => ({ ...line, fresh: undefined, was: undefined, ...("pieces" in line ? { pieces: line.pieces.map((one) => ({ ...one, fresh: undefined })) } : {}) })),
    }));
  };
  /** Where the engine would ask for what changed. Locked and removed lines stay as they are. */
  function record() {
    if (!keeping || long) return;
    const said: string[] = [];
    for (const { who, line: id, piece, set, name, news: words } of rounds[round++] ?? []) {
      const page = pages.find((one) => one.who.id === who && !one.seen);
      const line = page?.lines.find((one) => one.id === id);
      if (!page || line?.locked || (!line && (!name || page.removed?.includes(name)))) continue;
      let changed: LedgerLine;
      if (!line) changed = { id, name: name!, text: String(set), fresh: "new" };
      else if ("pieces" in line) changed = { ...line, pieces: line.pieces.map((one) => (one.name === piece ? { ...one, state: String(set), fresh: "changed" } : one)) };
      else if ("now" in line) changed = { ...line, now: Number(set), fresh: "changed", was: String(line.now) };
      else changed = { ...line, text: String(set), fresh: "changed", was: line.text };
      correct(who, changed);
      if (!said.length) toldOf = who;
      said.push(words);
    }
    news = said;
  }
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

  const shown = $derived(hidden ? lines.filter((line) => !line.aside) : lines);
  // The story, and what was last said about it, until the story goes on.
  const told = $derived(lines.findLastIndex((line) => !line.aside && !line.note));
  const beats = $derived(lines.filter((line, index) => !line.note && (!line.aside || (index > told && !hidden))));
  const at = $derived(Math.max(0, where ? beats.findIndex((line) => line.id === where) : beats.length - 1));
  const beat = $derived(beats[at]!);
  const newest = $derived(shown.findLast((line) => line.by && !line.note)?.id);
  const lit = $derived(reading ? (busy ? lines.find((line) => line.id === busy)?.by : lines.find((line) => line.id === newest)?.by) : beat.aside ? undefined : beat.by);
  const saying = (line: Line) => line.texts[line.at - 1]!;
  const reads = (aside: string) =>
    aside === "everyone" ? "everyone in the scene reads it" : aside === "nobody" ? "nobody else reads it" : aside === "narrator" ? "the narrator reads it too" : `${speaker(aside)?.name} reads it too`;

  // One tells a story, one nods. The scene has to suit both.
  const script = [
    { by: "wren", text: "Wren turns the ledger around so that you can read it. “One room. It has been *asking* for you.”" },
    { by: "ivo", text: "“She says that to everyone,” says Ivo, and opens his collar to the heat of the fire. “It is only true on Thursdays.”" },
    { by: "maren", text: "By the door, Maren stops playing. “Let the poor thing sit down first.”" },
    { by: "tam", text: "Tam nods." },
    {
      by: "ottoline",
      text: [
        "Ottoline finishes counting her buttons and begins again, and it is some time before anyone understands that she has started to tell a story.",
        "“My sister had that room, the winter the river stopped. She went up with a candle and a book and came down in *April*. She was not hungry. She was a little cross to have been called, because there were four pages left.”",
        "She holds a button up to the lamp. It is brass, and there is a small ship on it.",
        "“She said that the window looks out on a harbour. We are nine days from the sea, my dear. I have walked it. But when she took off her boots there was sand in them, and she never did tell me who had taught her to tie her laces like that.”",
        "The button goes back into its row. “So I should ask for an extra blanket, and I should leave the window alone.”",
      ].join("\n\n"),
    },
    { by: "grum", text: "“Sand,” says Grum." },
    { by: "narrator", text: "Upstairs, the fourth step creaks again. This time the fifth one answers it." },
    { by: "halden", text: "Halden takes the pipe out of his mouth, considers it, and puts it back." },
    { by: "brannoc", text: "“I built that stair,” says Brannoc. “It had *eleven* steps.”" },
    { by: "rook", text: "Captain Rook has moved a chair so that it faces the door. “Nobody asked who else is staying.”" },
    { by: "ilse", text: "Ilse listens at the wall. “It is only the snow,” she says, a little too late." },
    { by: "corin", text: "“Then we go up together,” says Corin." },
    { by: "sefa", text: "Sefa has written all of it down. “Which April?” she asks." },
  ];
  let failing = untrack(() => (fails ? 2 : 0));
  let slow = $state(false);
  let turn = 0;
  const line = (by: string) =>
    script.find((one) => one.by === by)?.text ?? `${speaker(by)?.name} looks at the stairs and says nothing.`;
  const shuffled = (ids: string[]) => ids.map((id) => [Math.random(), id] as const).sort(([a], [b]) => a - b).map(([, id]) => id);

  const here = () => script.filter((one) => everyone.some(({ id }) => id === one.by));

  /** Who is next, or nobody when it is the person's turn. */
  function pick(): string | undefined {
    if (turns === "list" || turns === "random") {
      if (!run!.round.length && (run!.asked || !run!.ids.length)) run!.round = turns === "list" ? [...order] : shuffled(order);
      return run!.round.shift();
    }
    if (turns === "choose" && !run!.asked) return undefined;
    return here()[turn++ % here().length]!.by;
  }
  /** Whose turn it would be, kept while someone else is asked to go first. */
  let due: string | undefined;
  function halt() {
    slow = false;
    clearInterval(timer);
    busy = soon = undefined;
  }
  function finish(why?: string, on = true) {
    halt();
    if (run?.ids.length) record();
    if (why) ended = { why, ids: run?.ids ?? [], on };
    run = due = undefined;
    paused = mine = false;
  }
  function begin(of: number, asked: boolean) {
    run = undefined;
    finish();
    news = [];
    before = pages;
    stopped = false;
    ended = undefined;
    where = undefined;
    run = { of, ids: [], asked, round: [] };
  }
  function ready(by: string) {
    clearInterval(timer);
    soon = by;
    let left = pause * 10;
    timer = setInterval(() => {
      if (!text && !paused && !held && --left < 0) reply(by);
    }, 100);
  }
  function follow() {
    if (!run) return;
    const { of, asked, ids } = run;
    // Where the engine would hear that nobody has more to say.
    const rest = turns === "natural" || turns === "choose" ? turn >= here().length : ids.length > 0 && !run.round.length;
    if (asked && !next && !due && rest) return finish("The scene has come to rest.");
    if (ids.length >= of) {
      return finish(
        asked ? `They stopped at your limit of ${of} replies.` : of === 1 ? undefined : turns === "list" ? "Everyone has spoken. Your turn." : `They stopped after ${of} replies.`,
        asked,
      );
    }
    due ??= pick();
    const by = next ?? due;
    if (!by) return finish("Tap who speaks next.", false);
    if (mine) paused = true;
    ready(by);
  }
  function reply(by: string, to?: Line["aside"]) {
    halt();
    if (next === by) next = undefined;
    if (due === by) due = undefined;
    // Asked to go first, they had their turn of this round.
    if (run) run.round = run.round.filter((id) => id !== by);
    const id = crypto.randomUUID();
    lines.push({ id, by, at: 1, texts: [""], aside: to });
    run?.ids.push(id);
    busy = id;
    const all = (to ? "Of course, we can take it slower. Should Ottoline stay in this scene?" : line(by)).split(" ");
    if (failing) {
      const why = failing-- === 2 ? "did not answer" : "declined to write this";
      const wait = setTimeout(() => (slow = true), 3000);
      timer = setInterval(() => {
        clearTimeout(wait);
        slow = false;
        lines = lines.filter((one) => one.id !== id);
        if (run) run.ids = run.ids.filter((one) => one !== id);
        finish(`${speaker(by)?.name}’s AI ${why}.`);
        ended!.retry = true;
      }, 7000);
      return;
    }
    let words = 0;
    timer = setInterval(() => {
      words += 1;
      lines.find((one) => one.id === id)!.texts[0] = all.slice(0, words).join(" ");
      if (words < all.length) return;
      halt();
      follow();
    }, 60);
  }
  let stopped = $state(untrack(() => cut));
  function rewrite(line: Line, length: Length) {
    const now = saying(line);
    const first = now.split(/(?<=[.”])\s/)[0]!;
    line.texts.push(length === "shorter" ? first : length === "longer" ? `${now}\n\n${script[0]!.text}` : now);
    line.at = line.texts.length;
  }
  const stop = () => {
    next = undefined;
    finish("You stopped them.");
  };
  function send() {
    const to = aside ? readers : undefined;
    const chosen = aside ? undefined : next;
    begin(aside || chosen !== undefined && turns === "choose" ? 1 : turns === "list" ? order.length : replies, false);
    lines.push({ id: crypto.randomUUID(), at: 1, texts: [text.trim()], aside: to });
    text = "";
    turn = 0;
    const by = to ? "outside" : (chosen ?? pick());
    if (by) reply(by, to);
    else finish("Tap who speaks next.", false);
  }
  function talk() {
    begin(most, true);
    turn = 0;
    follow();
  }
  /** Tapping someone makes them next, once. With nobody talking it gives that one reply. */
  function call(id: string) {
    const back = next === id;
    next = back ? undefined : id;
    if (busy) return;
    if (!run) {
      if (back) return;
      begin(1, false);
      return ready(id);
    }
    if (back && run.of === 1) return finish();
    if (back) follow();
    else ready(id);
  }
  function hold() {
    paused = !(paused || mine);
    mine = false;
  }
  function myTurn() {
    mine = !mine;
    if (!busy) paused = mine;
  }
  function takeBack() {
    const gone = ended!.ids;
    lines = lines.filter((line) => !gone.includes(line.id));
    where = ended = undefined;
    if (news.length) round -= 1;
    pages = before;
    news = [];
  }
  $effect(() => () => clearInterval(timer));
  const copy = () => toast("Copied");
</script>

{#snippet place()}<Stamp {...stamp} onchange={(changed) => (stamp = changed)} />{/snippet}
{#snippet more()}
  {#if keeping}<IconButton icon="book" label="Ledger" aria-haspopup="dialog" onclick={() => openLedger()} />{/if}
  <IconButton icon="more" label="Cast, memory and scene" aria-haspopup="dialog" onclick={() => (menu = true)} />
{/snippet}
{#snippet again()}
  <Rewrite onwrite={(length) => rewrite(beat, length)} />
  <IconButton icon="idea" label="Nudge the next reply" onclick={() => toast("The nudges open here")} />
  <IconButton icon="sound" label="Read aloud" onclick={() => toast("It is read aloud here")} />
  <IconButton icon="picture" label="Picture of this moment" onclick={() => toast("The easel opens here")} />
{/snippet}
{#snippet after()}
  {#if news.length && !run}<LedgerNews {news} onopen={() => openLedger(toldOf)} />{/if}
  {#if soon}<NextUp who={speaker(soon)!} seconds={pause} held={!!text} paused={paused || held} yours={mine && paused} onundo={next === soon ? () => call(next!) : undefined} />
  {:else if slow}
    <StoryNote
      text="{speaker(lines.find((line) => line.id === busy)?.by)?.name}’s AI is still reading."
      action={{ label: "Use another model", onclick: () => toast("The model picker opens here") }}
    />
  {:else if stopped}
    <StoryNote
      text="This reply reached the length limit."
      action={{ label: "Finish this reply", onclick: () => (stopped = false) }}
    />
  {:else if ended}
    <StoryNote
      text={ended.why}
      action={ended.on ? { label: ended.retry ? "Try again" : "Keep going", onclick: talk } : undefined}
      also={ended.retry
        ? { label: "Use another model", onclick: () => toast("The model picker opens here") }
        : ended.ids.length
        ? { label: ended.ids.length === 1 ? "Take it back" : `Take back all ${ended.ids.length}`, onclick: takeBack }
        : undefined}
    />
  {/if}
{/snippet}
{#snippet write()}
  <Compose
    bind:text
    bind:aside
    bind:reader={readers}
    readers={[
      { value: "narrator", label: "The narrator" },
      { value: "everyone", label: "Everyone" },
      ...everyone.map(({ id, name }) => ({ value: id, label: name })),
      { value: "nobody", label: "Nobody else" },
    ]}
    next={soon === next ? undefined : speaker(next)?.name}
    helper="Keeper"
    {onhelper}
    onsend={send}
    onstop={run ? stop : undefined}
    ontalk={run ? undefined : talk}
    talk={run && run.of > 1 ? { at: run.ids.length + (busy ? 0 : 1), of: run.asked ? undefined : run.of, paused: paused || mine, busy: !!busy } : undefined}
    onpause={hold}
    mine={{ next: mine, onclick: myTurn }}
    narrator={{ name: "narrator", next: next === "narrator", onclick: () => call("narrator") }}
    turns={{ label: orderNames[turns], onclick: () => (menu = true) }}
    onanyone={() => (next = undefined)}
  />
{/snippet}

{#if reading}
  <ReadBack
    title="The Last Room at the Lantern"
    back={{ label: "Your stories", href: "#stories" }}
    src={inn}
    stamp={stamped ? place : undefined}
    menu={more}
    cast={[...everyone, narrator]}
    {lit}
    called={next}
    oncall={call}
    onmodel={() => toast("The model picker opens here")}
    onbring={() => toast("The list of people opens here")}
    onscene={() => (reading = false)}
    {write}
  >
    <StoryLog items={shown} key={(line) => line.id}>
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
            aside={line.aside === undefined ? undefined : {
              readers: reads(line.aside),
              onshare: line.aside !== "everyone" && line.by ? () => (line.aside = "everyone") : undefined,
            }}
            writing={line.id === busy}
            active={line.id === (picked ?? newest)}
            onpick={() => (picked = line.id)}
            onmodel={() => toast("The model picker opens here")}
            versions={{ at: line.at, count: line.texts.length }}
            onversion={(version) => (line.at = version)}
            onedit={(changed) => (line.texts[line.at - 1] = changed)}
            oncopy={copy}
          >
            {#snippet tools()}
              {#if line.by}<Rewrite onwrite={(length) => rewrite(line, length)} />{/if}
              <IconButton icon="branch" label="Branch from here" />
              <MarkPicker reason={line.mark} {reasons} onchange={(mark) => (line.mark = mark)} />
            {/snippet}
          </Message>
        {/if}
      {/snippet}
      {#snippet end()}
        {#if hidden && lines.length > shown.length}
          <StoryNote
            text="{lines.length - shown.length} out-of-character messages are hidden. The AI is still sent them."
            action={{ label: "Show them", onclick: () => (hidden = false) }}
          />
        {/if}
        {@render after()}
        {#if !run}
          <Ideas
            ideas={["Take the key and head for the stairs", "Ask Tam what he heard"]}
            onpick={(idea) => (text = idea)}
          />
        {/if}
      {/snippet}
    </StoryLog>
  </ReadBack>
{:else}
  <Stage
    title="The Last Room at the Lantern"
    back={{ label: "Your stories", href: "#stories" }}
    src={inn}
    stamp={stamped ? place : undefined}
    menu={more}
    cast={everyone}
    {lit}
    {soon}
    called={next}
    oncall={call}
    order={turns === "list" ? order : undefined}
    onmore={() => (everybody = true)}
    {write}
  >
    <Said
      who={speaker(beat.by)}
      text={saying(beat)}
      aside={beat.aside && reads(beat.aside)}
      writing={beat.id === busy}
      at={at + 1}
      count={beats.length}
      onat={(to) => (where = to === beats.length ? undefined : beats[to - 1]!.id)}
      onread={() => (reading = true)}
      onmodel={() => toast("The model picker opens here")}
      oncopy={copy}
      after={at === beats.length - 1 && (soon || slow || stopped || ended || news.length) ? after : undefined}
      tools={beat.by ? again : undefined}
    />
  </Stage>
{/if}

<!-- Nothing is asked for while nobody is looking. -->
<svelte:document onvisibilitychange={() => document.hidden && run && (paused = true)} />

<Dialog title="This story" side bind:open={menu}>
  <TurnOrder
    {turns}
    onturns={(to) => (turns = to)}
    order={order.map((id) => speaker(id)!)}
    onorder={(ids) => (order = ids)}
  />
  <TalkSettings bind:replies bind:pause bind:most />
  <Switch label="Keep a Ledger" hint="What everyone is doing and wearing. One more AI request after each of your messages." bind:checked={keeping} />
  {#if keeping}<Select label="Kept by" value="same" options={[{ value: "same", label: "The same AI as the story" }, { value: "small", label: "Lantern 12B" }]} hint="A small model may miss that something is secret." />{/if}
  <Switch label="Show time and place" bind:checked={stamped} />
  <Switch
    label="Hide out-of-character messages"
    hint="Only from you. The AI is still sent them."
    bind:checked={hidden}
  />
</Dialog>

<Dialog title="Everyone in the scene" side bind:open={everybody}>
  <WholeCast
    cast={everyone}
    {lit}
    called={next}
    oncall={(id) => {
      call(id);
      everybody = false;
    }}
  />
</Dialog>

<Dialog title="Ledger" wide bind:open={ledger} onclose={looked}>
  <Ledger {pages} bind:open={whose} onchange={correct} onremove={drop} onallow={allow} />
</Dialog>
