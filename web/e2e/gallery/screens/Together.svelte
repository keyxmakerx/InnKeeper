<script lang="ts">
  import { untrack } from "svelte";
  import Button from "../../../src/ui/Button.svelte";
  import type { Speaker } from "../../../src/ui/cast";
  import Compose from "../../../src/ui/Compose.svelte";
  import Covered from "../../../src/ui/Covered.svelte";
  import Dialog from "../../../src/ui/Dialog.svelte";
  import HereNow from "../../../src/ui/HereNow.svelte";
  import IconButton from "../../../src/ui/IconButton.svelte";
  import Message from "../../../src/ui/Message.svelte";
  import Notice from "../../../src/ui/Notice.svelte";
  import Players, { type Player } from "../../../src/ui/Players.svelte";
  import ReadBack from "../../../src/ui/ReadBack.svelte";
  import Said from "../../../src/ui/Said.svelte";
  import Stage from "../../../src/ui/Stage.svelte";
  import Stamp from "../../../src/ui/Stamp.svelte";
  import StoryLog from "../../../src/ui/StoryLog.svelte";
  import StoryNote from "../../../src/ui/StoryNote.svelte";
  import Switch from "../../../src/ui/Switch.svelte";
  import { toast } from "../../../src/ui/toasts.svelte.ts";
  import { faces, lantern } from "./data";
  import { admin, personas, table } from "./players";

  type Props = { now?: "here" | "covered" | "away" | "left" | "asks" | "host" | "apart" };
  let { now = "here" }: Props = $props();
  const host = $derived(now === "host");
  const me = $derived(host ? personas.dario : personas.mara);

  const others: Speaker[] = $derived([
    { id: "wren", name: "Wren", accent: "orange", src: faces.wren.src, model: "Harbour Large" },
    { id: "ivo", name: "Ivo", accent: "purple", src: faces.ivo.src, model: "Harbour Large" },
    ...(now === "left" ? [] : [{ ...personas.tam, player: "Juno" }]),
    host ? { ...personas.mara, player: "Alex" } : { ...personas.dario, player: "Robin" },
  ]);
  const narrator: Speaker = { id: "narrator", name: "Narrator", narrator: true, model: "Harbour Large" };
  const speaker = (id?: string): Speaker | undefined => (id === "tam" ? { ...personas.tam, player: "Juno" } : [...others, narrator].find((one) => one.id === id));

  type Line = { id: string; by?: string; text: string; covered?: boolean };
  const parting: Line[] = [
    { id: "b", by: "dario", text: "Dario shakes the snow from his hood and counts the exits. “Two doors, and one of them is painted on.”" },
    { id: "w", by: "wren", text: "Wren puts the shutters to. “If anybody means to look at that boat, do it before the tide does.”" },
    { id: "t", by: "tam", text: "Tam is down at the harbour before anybody has a coat on. “Come on,” he shouts against the wind. “All of you!”" },
  ];
  let lines = $state<Line[]>(untrack(() => now === "apart") ? parting : [
    { id: "a", by: "narrator", text: "The storm has been at the shutters since dusk. Four people sit where there were three." },
    { id: "b", by: "dario", text: "Dario shakes the snow from his hood and counts the exits. “Two doors, and one of them is painted on.”" },
    { id: "c", by: "ivo", covered: true, text: "In the cellar, Ivo holds the lamp close to Tam’s face. “You will tell Mara that the door was *open*. That is all you will tell her.”" },
    { id: "d", by: "wren", text: "Wren sets down three cups and keeps the fourth in her hand. “And where has Tam been, with cobwebs on his sleeve?”" },
    { id: "e", by: "tam", text: "Tam rubs at the sleeve, which makes it worse. “The cellar door was open,” he says, a little too quickly, and looks at Mara." },
  ]);
  let opened = $state<string[]>([]);
  /** Juno took everybody along. Whoever would rather stay is in a group of their own from then on. */
  let along = $state(untrack(() => now === "apart"));
  let stayed = $state(false);
  let always = $state(false);
  let split = $state(true);
  function stay() {
    along = false;
    stayed = true;
    lines = lines.map((one) => (one.id === "t" ? { ...one, covered: true } : one));
    where = "w";
    timer = setTimeout(() => {
      lines.push(
        { id: "t2", by: "dario", covered: true, text: "Dario holds the lantern over the side. “This rope was cut,” he says." },
        { id: "t3", by: "ivo", covered: true, text: "Ivo looks at the rope for a moment too long. “Then we had better not say so at the inn.”" },
      );
    }, 2500);
  }
  let where = $state<string | undefined>(untrack(() => (now === "covered" ? "c" : undefined)));
  let reading = $state(false);
  let text = $state("");
  let who = $state(untrack(() => now === "host"));
  let first = $state(false);
  let taking = $state<Player>();
  let leaving = $state(false);
  let wipe = $state(false);
  let reporting = $state(false);
  let picked = $state<string[]>([]);
  let asked = $state(true);
  let stage = $state<"writing" | "wait" | "quiet">("writing");
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => () => clearTimeout(timer));

  const hidden = (line: Line) => !host && !always && !!line.covered;
  /** Covered messages in a row are one step. */
  const beats = $derived(lines.reduce<{ id: string; lines: Line[] }[]>((all, line) => {
    const last = all.at(-1);
    if (last && hidden(line) && hidden(last.lines[0]!)) return [...all.slice(0, -1), { ...last, lines: [...last.lines, line] }];
    return [...all, { id: line.id, lines: [line] }];
  }, []));
  const at = $derived(Math.max(0, where ? beats.findIndex((one) => one.id === where) : beats.length - 1));
  const beat = $derived(beats[at]!.lines[0]!);
  const nearby = $derived(stayed ? others.filter((one) => one.id === "wren") : others);
  let players = $state<Player[]>(untrack(() => table.map((one) => ({
    ...one,
    self: host ? one.host : one.self,
    ...(one.host && (now === "away" || now === "left") ? { now: "away" as const } : {}),
  })).filter((one) => now !== "left" || one.id !== "juno")));

  function send() {
    lines.push({ id: crypto.randomUUID(), text: text.trim() });
    text = "";
    where = undefined;
    along = false;
    stage = "wait";
    clearTimeout(timer);
    if (now === "away") return;
    timer = setTimeout(() => {
      lines.push({ id: crypto.randomUUID(), by: "wren", text: "“Open,” says Wren. She puts the fourth cup down after all. “I locked it myself.”" });
      stage = "quiet";
    }, 3500);
  }
  const cover = (id: string, open: boolean) => (opened = open ? [...opened, id] : opened.filter((one) => one !== id));
</script>

{#snippet place()}<Stamp time="Day 3, past midnight" place={now === "apart" && !stayed ? "The harbour" : "The common room"} onplace={() => (location.hash = "map-drawn")} />{/snippet}
{#snippet quiet(line: Line)}
  {#if along && line.id === "t"}<StoryNote text="You went along to the harbour." action={{ label: "Stay at the common room", onclick: stay }} />
  {:else if stayed && line.id === "w"}<StoryNote text="Tam leaves." />{/if}
{/snippet}
{#snippet more()}
  <IconButton icon="people" label="Who plays, {players.length}" aria-haspopup="dialog" onclick={() => (who = true)} />
{/snippet}
{#snippet write()}
  {#if now === "left"}
    <HereNow icon="hourglass" text="Waiting for Robin." more="Juno has left the story. Nobody can write until Robin is back, because Robin’s browser first changes the lock." />
  {:else}
    {#if now === "away"}
      <HereNow people={[personas.dario]} text="Robin is away." more="Write on, all of you can read it. The characters answer when Robin is back." />
    {:else if now === "asks" && asked}
      <HereNow icon="key" text="Robin wants to use another AI." more="Quill 70B would read what you wrote here and what you write from now on. It gets nothing of this story until everybody has said yes.">
        <Button small look="main" onclick={() => { asked = false; toast("Quill 70B may read what you write here"); }}>Allow it</Button>
        <Button small onclick={() => { asked = false; toast("Robin is told. The story stays with the AI it has."); }}>No</Button>
      </HereNow>
    {:else if stage === "writing"}
      <HereNow people={[personas.tam]} text="Juno is writing" writing />
    {:else if stage === "wait"}
      <HereNow people={[personas.tam, personas.dario]} text="The characters answer once nobody is writing." />
    {/if}
    <Compose
      bind:text
      aside={false}
      reader="everyone"
      readers={[{ value: "everyone", label: "Everyone" }, { value: "narrator", label: "The narrator" }]}
      onanyone={() => {}}
      onhelper={() => {}}
      helper="Keeper"
      onsend={send}
      ontalk={now === "away" ? undefined : () => toast("They talk among themselves until somebody writes")}
      narrator={now === "away" ? undefined : { name: "Narrator", next: false, onclick: () => toast("The narrator goes next") }}
      playing={{ name: me.name, src: me.src, accent: me.accent, onclick: () => toast("You bring one person to a shared story") }}
    />
  {/if}
{/snippet}

{#if reading}
  <ReadBack title={lantern.title} back={{ label: "Your stories", href: "#list" }} src={lantern.src} stamp={place} menu={more} cast={[...nearby, narrator]} lit={beat.by} oncall={() => {}} onbring={() => toast("The list of people opens here")} onscene={() => (reading = false)} {write}>
    <StoryLog items={beats} key={(one) => one.id}>
      {#snippet row(one)}
        {const line = $derived(one.lines[0]!)}
        {#if hidden(line)}
          <Covered persona={me.name} count={one.lines.length} bind:open={() => opened.includes(line.id), (open) => cover(line.id, open)}>{#each one.lines as each (each.id)}<Message who={speaker(each.by)} text={each.text} />{/each}</Covered>
        {:else}<Message who={speaker(line.by)} name={me.name} text={line.text} />{@render quiet(line)}{/if}
      {/snippet}
    </StoryLog>
  </ReadBack>
{:else}
  <Stage title={lantern.title} back={{ label: "Your stories", href: "#list" }} src={lantern.src} stamp={place} menu={more} cast={nearby} lit={hidden(beat) && !opened.includes(beat.id) ? undefined : beat.by} oncall={(id) => toast(speaker(id)?.player ? `${speaker(id)!.player} is asked to write for ${speaker(id)!.name}` : `${speaker(id)?.name} answers next`)} {write}>
    {#if hidden(beat)}
      <div class="cover">
        <Covered persona={me.name} count={beats[at]!.lines.length} bind:open={() => opened.includes(beat.id), (open) => cover(beat.id, open)}>{#each beats[at]!.lines as each (each.id)}<Message who={speaker(each.by)} text={each.text} />{/each}</Covered>
        <div class="steps">
          <IconButton icon="back" label="Earlier" disabled={at === 0} onclick={() => (where = beats[at - 1]!.id)} />
          <span>{at + 1} of {beats.length}</span>
          <IconButton icon="next" label="Later" disabled={at === beats.length - 1} onclick={() => (where = beats[at + 1]!.id)} />
        </div>
      </div>
    {:else}
      <Said who={speaker(beat.by)} text={beat.text} at={at + 1} count={beats.length} onat={(to) => (where = beats[to - 1]!.id)} onread={() => (reading = true)}>
        {#snippet after()}{@render quiet(beat)}{/snippet}
      </Said>
    {/if}
  </Stage>
{/if}

<Dialog title="Who plays" side bind:open={who}>
  <Players label="Who plays" {players}>
    {#snippet action(one)}{#if host && !one.self}<Button small onclick={() => (taking = one)}>Take out</Button>{/if}{/snippet}
  </Players>
  {#if host}
    <div class="stack">
      <Button icon="add" href="#invite">Invite somebody</Button>
      <Switch label="Everyone writes once first" hint="The characters wait until each of you had a turn. Otherwise they answer 5 seconds after the last one stops writing." bind:checked={first} />
      <Switch label="The group may split up" hint="Your AI then plays one place after the other. That costs more and takes longer." bind:checked={split} />
      <Notice>The story runs in this window. Keep it open while you play, or the characters wait.</Notice>
      <Button icon="stop" onclick={() => (leaving = true)}>End it for everyone</Button>
    </div>
  {:else}
    <div class="stack">
      <Notice title="Robin is the host">Harbour Large reads the story and answers for the characters. Robin keeps their secrets and memories.</Notice>
      <Switch label="Always show what happens elsewhere" hint="Only for you. Mara still doesn’t know it." bind:checked={always} />
      <Button icon="banner" onclick={() => { who = false; reporting = true; }}>Report messages</Button>
      <Button icon="leave" onclick={() => (leaving = true)}>Leave the story</Button>
    </div>
  {/if}
</Dialog>

<Dialog open={!!taking} title="Take {taking?.name} out?" onclose={() => (taking = undefined)}>
  <p>They can’t read or write anything new from this moment. What {taking?.persona.name} said stays in the story.</p>
  <p class="gap">They may have kept what they already read.</p>
  {#snippet actions()}<Button onclick={() => (taking = undefined)}>Cancel</Button><Button look="danger" onclick={() => { const gone = taking!; players = players.filter((one) => one.id !== gone.id); taking = undefined; toast(`${gone.name} is out`); }}>Take {taking?.name} out</Button>{/snippet}
</Dialog>

<Dialog bind:open={leaving} title={host ? "End it for everyone?" : "Leave the story?"}>
  <p>{host ? "Nobody can write in it any more. You keep the story as your own, and the others have 30 days to keep a copy of what they could read." : "What you wrote stays under Mara’s name, unless you delete it now. Copies, and what the AI remembered, keep it. You can keep a copy of your own for 30 days, and come back only by a new link."}</p>
  {#if !host}<div class="gap"><Switch look="box" label="Delete what I wrote" bind:checked={wipe} /></div>{/if}
  {#snippet actions()}<Button onclick={() => (leaving = false)}>Cancel</Button><Button look="danger" onclick={() => (location.hash = "ended")}>{host ? "End it" : "Leave"}</Button>{/snippet}
</Dialog>

<Dialog bind:open={reporting} title="Report messages">
  <p>{admin}</p>
  <ul class="picks">
    {#each lines.filter((line) => speaker(line.by)?.player) as line (line.id)}
      <li><Switch look="box" label="{speaker(line.by)!.player}: {line.text}" checked={picked.includes(line.id)} onchange={(event) => (picked = event.currentTarget.checked ? [...picked, line.id] : picked.filter((one) => one !== line.id))} /></li>
    {/each}
  </ul>
  <p>They read only the messages you tick, until they have decided. Backups may keep them longer. Your name is not shown to Juno or Robin, but they can probably guess.</p>
  {#snippet actions()}<Button onclick={() => (reporting = false)}>Cancel</Button><Button look="main" disabled={!picked.length} onclick={() => { reporting = false; picked = []; toast("Reported. Thank you."); }}>Report {picked.length || ""}</Button>{/snippet}
</Dialog>

<style>
  .cover { width: min(820px, 100% - 44px); max-height: 46dvh; margin: 0 auto; overflow-y: auto; }
  .steps { display: flex; align-items: center; justify-content: center; gap: 8px; width: fit-content; margin: 6px auto 0; padding: 0 6px; border-radius: 22px; background: var(--glass); font-size: 14px; }
  .stack { display: grid; gap: 14px; margin-top: 18px; justify-items: start; }
  .gap { margin-top: 12px; }
  .picks { display: grid; gap: 8px; margin: 14px 0; }
  @media (max-width: 640px) { .cover { width: auto; margin: 0 8px; } }
</style>
