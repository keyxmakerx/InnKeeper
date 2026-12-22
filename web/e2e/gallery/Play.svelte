<script lang="ts">
  import { untrack } from "svelte";
  import type { Speaker } from "../../src/ui/cast";
  import Compose from "../../src/ui/Compose.svelte";
  import Dialog from "../../src/ui/Dialog.svelte";
  import IconButton from "../../src/ui/IconButton.svelte";
  import Ideas from "../../src/ui/Ideas.svelte";
  import Message from "../../src/ui/Message.svelte";
  import ReadBack from "../../src/ui/ReadBack.svelte";
  import Said from "../../src/ui/Said.svelte";
  import Stage from "../../src/ui/Stage.svelte";
  import Stamp from "../../src/ui/Stamp.svelte";
  import StoryLog from "../../src/ui/StoryLog.svelte";
  import StoryNote from "../../src/ui/StoryNote.svelte";
  import Switch from "../../src/ui/Switch.svelte";
  import { toast } from "../../src/ui/toasts.svelte.ts";
  import inn from "./art/inn.webp";
  import ivo from "./art/ivo.webp";
  import wren from "./art/wren.webp";

  type Line = {
    id: string;
    /** Nobody means the person. */
    by?: string;
    texts: string[];
    at: number;
    aside?: "one" | "everyone";
    event?: string;
    note?: boolean;
  };

  let { long = false, onhelper }: { long?: boolean; onhelper: () => void } = $props();

  const cast: Speaker[] = [
    { id: "wren", name: "Wren", accent: "orange", src: wren, model: "Lantern 12B" },
    { id: "ivo", name: "Ivo", accent: "purple", src: ivo, model: "Quill 70B" },
    { id: "ottoline", name: "Ottoline", accent: "teal", model: "Harbour Large" },
    { id: "tam", name: "Tam", accent: "blue", model: "Lantern 12B" },
  ];
  const narrator: Speaker = { id: "narrator", name: "Narrator", narrator: true, model: "Harbour Large" };
  const crowd: Speaker[] = Array.from({ length: 20 }, (_, index) => ({
    id: `guest-${index + 1}`,
    name: `Guest ${index + 1}`,
    accent: "gray",
    model: "Lantern 12B",
  }));
  const everyone = $derived(long ? [...cast, ...crowd] : cast);
  const speaker = (id?: string) => [...everyone, narrator].find((one) => one.id === id);

  const start: Line[] = [
    { id: "a", by: "narrator", at: 1, event: "The Storm Breaks", texts: ["The storm has been at the shutters since dusk. Somewhere above, the fourth step creaks, though nobody is on it."] },
    { id: "b", by: "wren", at: 1, texts: ["She does not look up from the ledger. “You’re letting the snow in, and it hasn’t *paid*.”"] },
    { id: "c", at: 1, aside: "one", texts: ["Can we slow down a little here? I like the mood."] },
    { id: "d", by: "wren", at: 1, aside: "one", texts: ["Of course. Nobody touches the stairs until you do. The notes are at https://notes.example/stairs."] },
    { id: "e", at: 1, texts: ["I knock the snow off my coat. “Is there a room left?”"] },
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
  let all = $state(false);
  let next = $state<string>();
  let picked = $state<string>();
  let where = $state<string>();
  let busy = $state<string>();
  let menu = $state(false);
  let stamped = $state(true);
  let hidden = $state(false);
  let stamp = $state({ time: "Day 3, past midnight", place: "The common room" });
  let timer: ReturnType<typeof setInterval> | undefined;

  const shown = $derived(hidden ? lines.filter((line) => !line.aside) : lines);
  const beats = $derived(lines.filter((line) => !line.aside && !line.note));
  const at = $derived(Math.max(0, where ? beats.findIndex((line) => line.id === where) : beats.length - 1));
  const beat = $derived(beats[at]!);
  const newest = $derived(shown.findLast((line) => line.by && !line.note)?.id);
  const lit = $derived(reading ? (busy ? lines.at(-1)?.by : lines.find((line) => line.id === newest)?.by) : beat.by);
  const saying = (line: Line) => line.texts[line.at - 1]!;
  const reader = $derived(speaker(next)?.name ?? "Wren");

  const answer = "Wren turns the ledger around so that you can read it. “One room. It has been *asking* for you.”";
  function stop() {
    clearInterval(timer);
    busy = undefined;
  }
  function send() {
    const to = aside ? (all ? "everyone" : "one") : undefined;
    lines.push({ id: crypto.randomUUID(), at: 1, texts: [text.trim()], aside: to });
    const id = crypto.randomUUID();
    lines.push({ id, by: next ?? "wren", at: 1, texts: [""], aside: to });
    text = "";
    where = undefined;
    busy = id;
    next = undefined;
    let words = 0;
    timer = setInterval(() => {
      words += 1;
      lines.at(-1)!.texts[0] = answer.split(" ").slice(0, words).join(" ");
      if (words >= answer.split(" ").length) stop();
    }, 60);
  }
  $effect(() => () => clearInterval(timer));
  const call = (id: string) => (next = next === id ? undefined : id);
  const copy = () => toast("Copied");
</script>

{#snippet place()}<Stamp {...stamp} onchange={(changed) => (stamp = changed)} />{/snippet}
{#snippet more()}
  <IconButton icon="more" label="Cast, memory and scene" aria-haspopup="dialog" onclick={() => (menu = true)} />
{/snippet}
{#snippet again()}
  <IconButton icon="retry" label="Write again" onclick={() => toast("A new version is written here")} />
{/snippet}
{#snippet write()}
  <Compose
    bind:text
    bind:aside
    bind:everyone={all}
    next={speaker(next)?.name}
    {reader}
    helper="Keeper"
    {onhelper}
    onsend={send}
    onstop={busy ? stop : undefined}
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
            aside={line.aside && {
              readers: line.aside === "everyone" ? "everyone reads it" : line.by ? "only they read it" : "only Wren reads it",
              onshare: line.aside === "one" && line.by ? () => (line.aside = "everyone") : undefined,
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
              {#if line.by}{@render again()}{/if}
              <IconButton icon="branch" label="Branch from here" />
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
        {#if !busy}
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
    called={next}
    oncall={call}
    onmore={() => (menu = true)}
    {write}
  >
    <Said
      who={speaker(beat.by)}
      text={saying(beat)}
      writing={beat.id === busy}
      at={at + 1}
      count={beats.length}
      onat={(to) => (where = to === beats.length ? undefined : beats[to - 1]!.id)}
      onread={() => (reading = true)}
      onmodel={() => toast("The model picker opens here")}
      oncopy={copy}
      tools={beat.by ? again : undefined}
    />
  </Stage>
{/if}

<Dialog title="This story" side bind:open={menu}>
  <Switch label="Show time and place" bind:checked={stamped} />
  <Switch
    label="Hide out-of-character messages"
    hint="Only from you. The AI is still sent them."
    bind:checked={hidden}
  />
</Dialog>
