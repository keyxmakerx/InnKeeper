<script module lang="ts">
  /** One of the parts below. */
  export type Part = "told" | "turns" | "kept" | "seen" | "events" | "readers";
</script>

<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
  import type { StoryColours as Colours } from "../../protocol/StoryColours";
  import type { TurnOrder as Order } from "../../protocol/TurnOrder";
  import type { Speaker } from "../../ui/cast";
  import Row from "../../ui/Row.svelte";
  import Slider from "../../ui/Slider.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TalkSettings from "../../ui/TalkSettings.svelte";
  import TurnOrder, { turnNames } from "../../ui/TurnOrder.svelte";
  import { alwaysThinks, lookUpThinking } from "../ai";
  import type { Choice } from "../ai/mine.svelte";
  import { address } from "../shell/address";
  import DirectorSettings from "./DirectorSettings.svelte";
  import Events from "./Events.svelte";
  import { hadOthers } from "./groups";
  import { plannedIn } from "./happens";
  import { hasMinors } from "../characters/level";
  import Level, { levels } from "../characters/Level.svelte";
  import InMind, { inMind } from "./InMind.svelte";
  import { saysAges } from "../characters/level";
  import { askedOther } from "./asked.svelte";
  import type { Playing } from "./playing.svelte";
  import { pace, paces } from "./reading.svelte";
  import StoryColours from "./StoryColours.svelte";
  import StoryReaders from "./StoryReaders.svelte";
  import TalkHere from "./TalkHere.svelte";
  import { talkHere } from "./talk-here";
  import { isOn } from "./talk-starts";
  import { inOrder, orders, turnsOf } from "./turns";
  import { uncovered } from "./uncovered.svelte";

  type Props = {
    playing: Playing;
    saved: SavedRoleplay;
    cast: readonly Speaker[];
    /** The part that is open from the start. */
    at?: Part;
    /** Other people play in this story too. */
    shared: boolean;
    /** Every model, also those that write nothing. */
    models: readonly Choice[];
    deciders: readonly Choice[];
    writers: readonly Choice[];
    /** Colours that are picked and not saved yet. */
    picked: Colours | null | undefined;
    /** Closes these settings. */
    onleave: () => void;
  };
  let { playing, saved, cast, at, shared, models, deciders, writers, picked = $bindable(), onleave }: Props = $props();
  const { story } = $derived(playing);

  let { most } = $state(untrack(() => saved.turns));
  let { limit, pause } = $state(untrack(() => saved.talk));

  // A slider passes many numbers on its way.
  let timer: ReturnType<typeof setTimeout> | undefined;
  function save() {
    clearTimeout(timer);
    timer = undefined;
    const talk = { limit, pause };
    void story.trySave([], (now) => ({ ...now, turns: { ...now.turns, most }, talk }));
  }
  $effect(() => {
    if (most === saved.turns.most && limit === saved.talk.limit && pause === saved.talk.pause) return;
    clearTimeout(timer);
    timer = setTimeout(save, 400);
  });
  onDestroy(() => {
    if (timer !== undefined) save();
  });

  const setOrder = (order: Order) =>
    story.trySave([], (now) => ({ ...now, turns: { ...now.turns, order } }));
  const people = $derived([...new Set(story.pieces.values())]);
  const minors = $derived(hasMinors(people));

  /** The AI that writes for everybody here, if it thinks whether or not it is asked. */
  let thinksAnyway = $state<string>();
  $effect(() => {
    const [first, ...others] = playing.writersOf(saved);
    let isGone = false;
    thinksAnyway = undefined;
    if (first && others.length === 0) {
      void Promise.resolve(lookUpThinking(first.target)).then(() => {
        if (!isGone && alwaysThinks(first.target)) thinksAnyway = first.name;
      });
    }
    return () => (isGone = true);
  });

  // How each part stands, for whoever only looks.
  const on = (label: string, is: boolean) => (is ? [label] : []);
  const inWords = (...all: string[]) => all.join(", ");
  const told = $derived(
    inWords(
      shared ? "As all of you write" : levels[minors ? "sfw" : (saved.level ?? "none")],
      ...on("short lines", isOn(saved, "short_lines")),
      ...on("thinks first", saved.think_first),
      ...on("moods", isOn(saved, "moods")),
      ...on("how people talk here", talkHere(story.books).is !== "off"),
    ),
  );
  const who = $derived(
    inWords(
      turnNames[turnsOf(saved.turns.order)],
      most === 1 ? "one reply" : `up to ${most} replies`,
      ...on("with a scene director", saved.director.model !== null),
    ),
  );
  const kept = $derived(
    inWords(
      saved.ledger.runs === "off" ? "No Ledger" : "The Ledger is kept",
      ...on("lore that fits comes in", saved.lore_fits),
      ...on(`${inMind(saved)} kept in mind`, inMind(saved) !== "usual"),
    ),
  );
  const seen = $derived(
    inWords(`Replies: ${paces[pace.at]!.name.toLowerCase()}`, ...on("time and place", saved.stamps === "shown"), ...on("own colours", !!saved.colours)),
  );
  const events = $derived(plannedIn(story));
  const readBy = $derived.by(() => {
    const count = saved.readers.length;
    return count === 0 ? "No AI service yet" : count === 1 ? "One AI service" : `${count} AI services`;
  });
</script>

<!-- In parts that unfold, each with how it stands now. -->
<div class="parts">
  <Row title="How it is told" line={told} open={at === "told"}>
    <div class="in">
      <Level
        value={saved.level}
        {people}
        {shared}
        onchange={(level) => {
          // The box for a missing age is right here, so the story does not say it again.
          if (saysAges(level, people)) askedOther.add(saved);
          void story.trySave([], (now) => ({ ...now, level }));
        }}
        onage={(id, age) => story.changePiece(id, (now) => ({ ...now, age }))}
        {onleave}
      />
      {#if !shared && !hadOthers(saved) && (minors || saved.level)}
        <p>
          <a href={minors || saved.level === "sfw" ? address.levels : address[saved.level!]}>What you want in all {levels[minors ? "sfw" : saved.level!]} stories</a>
        </p>
        {#if !minors && saved.level !== "sfw"}
          <p><a href={address.close(story.id)}>When it gets close, in this story</a></p>
        {/if}
      {/if}
      <!-- What an AI is told about the way of talking. Each one off means none of its words. -->
      <fieldset>
        <legend>How they talk</legend>
        <TalkHere {story} />
        <Switch
          label="Short lines in a talk"
          hint="While people talk, everyone says a line or two and waits. Only a story or a confession runs longer. Not in a tender moment or a fight, and not where you chose a length yourself."
          bind:checked={() => isOn(saved, "short_lines"),
          (short_lines) => void story.trySave([], (now) => ({ ...now, short_lines }))}
        />
        <Switch
          label="Skip dull parts"
          hint="When you set out on a journey, do chores or go to sleep, the story goes on at the end of it. Say something or stay a moment, and it stays too. Not in a tender or dangerous scene."
          bind:checked={() => isOn(saved, "skip_dull"),
          (skip_dull) => void story.trySave([], (now) => ({ ...now, skip_dull }))}
        />
        <Switch
          label="Think before each reply"
          hint={thinksAnyway
            ? `${thinksAnyway} thinks before every reply anyway, and InnKeeper can’t switch that off. Nobody sees its thoughts, but they cost tokens like the reply.`
            : "Whoever is next thinks first, and nobody sees the thoughts. Replies take up to three times as long and cost more tokens, with some AIs many more."}
          bind:checked={() => saved.think_first,
          (think_first) => void story.trySave([], (now) => ({ ...now, think_first }))}
        />
        {#if !shared && !minors && !hadOthers(saved)}
          <Switch
            label="Use my taste"
            hint="Now and then the narrator makes room for something you enjoy. No extra AI request for that. About every twentieth message of yours, one request looks for what you like."
            bind:checked={() => saved.taste !== false, (taste) => void story.trySave([], (now) => ({ ...now, taste }))}
          />
          <p><a href={address.taste}>Your taste</a></p>
        {/if}
        <Switch
          label="Traits"
          hint="The traits that you picked for the characters. Off, an AI gets only the text beside them."
          bind:checked={() => isOn(saved, "traits"),
          (traits) => void story.trySave([], (now) => ({ ...now, traits }))}
        />
        <Switch
          label="Moods"
          hint={saved.ledger.runs === "off"
            ? "Needs the Ledger, which is off."
            : "How someone feels in the Ledger colours their next replies, and wears off after a few. About 20 tokens at every third reply. Off at first, because readers liked the talk better without."}
          bind:checked={() => isOn(saved, "moods"),
          (moods) => void story.trySave([], (now) => ({ ...now, moods }))}
        />
      </fieldset>
    </div>
  </Row>
  <Row title="Who speaks when" line={who} open={at === "turns"}>
    <div class="in">
      <TurnOrder
        turns={turnsOf(saved.turns.order)}
        onturns={(turns) => setOrder(orders[turns])}
        order={cast}
        onorder={(ids) => story.trySave([], (now) => ({ ...now, cast: inOrder(now.cast, ids) }))}
      />
      <TalkSettings bind:replies={most} bind:pause bind:most={limit} />
      {#if saved.map.on || saved.elsewhere.length > 0}
        <Switch
          label="The group may split up"
          hint="Your AI then plays one place after the other. That costs more and takes longer."
          bind:checked={() => saved.may_split,
          (may_split) => void story.trySave([], (now) => ({ ...now, may_split }))}
        />
      {/if}
      <DirectorSettings {playing} {deciders} {writers} />
    </div>
  </Row>
  <Row title="Memory, Ledger and lore" line={kept} open={at === "kept"}>
    <div class="in">
      <InMind {playing} {saved} />
      <Switch
        label="Keep a Ledger"
        hint="What everyone is doing and wearing. One more AI request every few messages, and a small model may keep it badly. It may miss that something is secret."
        bind:checked={() => saved.ledger.runs !== "off",
        (on) =>
          void story.trySave([], (now) => ({
            ...now,
            ledger: { ...now.ledger, runs: on ? "by_itself" : "off" },
          }))}
      />
      <Switch
        label="Bring in lore that fits"
        hint="Also when nobody says one of its words. No extra AI request, and at most about 300 words more in a reply's request. A scene director, if this story has one, helps to choose."
        bind:checked={() => saved.lore_fits, (lore_fits) => void story.trySave([], (now) => ({ ...now, lore_fits }))}
      />
    </div>
  </Row>
  <Row title="What you see" line={seen} open={at === "seen"}>
    <div class="in">
      <Slider
        label="How fast replies appear"
        hint="The next one waits until you have had time to read. Only for you, on this device and in every story."
        min={0}
        max={paces.length - 1}
        format={(at) => paces[at]!.name}
        bind:value={pace.at}
      />
      <Switch
        label="Show time and place"
        bind:checked={() => saved.stamps === "shown",
        (shown) =>
          void story.trySave([], (now) => ({ ...now, stamps: shown ? "shown" : "background" }))}
      />
      <Switch
        label="Always show what happens elsewhere"
        hint="Only for you, on this device and in every story. {story.persona?.name ?? 'Whoever you play'} still doesn’t know it."
        bind:checked={uncovered.always}
      />
      <StoryColours
        value={saved.colours}
        bind:moved={picked}
        onchange={(colours) => story.trySave([], (now) => ({ ...now, colours }))}
      />
    </div>
  </Row>
  <Row title="Events" line={events ? `${events} planned` : "Let something happen one day"} open={at === "events"}><Events {playing} /></Row>
  <Row title="Who may read it" line={readBy} open={at === "readers"}><StoryReaders {story} {models} /></Row>
</div>

<style>
  .in {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
  legend {
    margin-bottom: 4px;
    font-weight: 600;
  }
</style>
