<script lang="ts">
  import { whereEventsStand } from "../../engine";
  import type { EventState } from "../../protocol/EventState";
  import type { EventStep } from "../../protocol/EventStep";
  import type { Piece } from "../../protocol/Piece";
  import Button from "../../ui/Button.svelte";
  import Select from "../../ui/Select.svelte";
  import Segments from "../../ui/Segments.svelte";
  import TextArea from "../../ui/TextArea.svelte";
  import Row from "../../ui/Row.svelte";
  import { dayParts, isOver, whenInStory } from "../../ui/plan";
  import { planValue } from "../characters/story/values";
  import { comesSomeTime, isOnlyHere, isSurprise, LONGEST, mayHaveSecrets, surpriseName, surpriseNumbers, takeOut, titleOf, WHEN, type When, whenOf, wishFor } from "./encounters";
  import { addEvents, eventsIn, hasNothingToSay, todayIn, toldIn, versionsOf, waitsFor } from "./happens";
  import type { Playing } from "./playing.svelte";
  import { storyOf } from "./scene";
  import SurpriseMe from "./SurpriseMe.svelte";
  import WhatChanged from "./WhatChanged.svelte";

  let { playing }: { playing: Playing } = $props();
  const { story } = $derived(playing);
  const events = $derived(eventsIn(story));
  const numbers = $derived(surpriseNumbers(events));
  const newest = $derived(story.branch.findLast(({ hidden }) => !hidden));
  const states = $derived.by(() => {
    try {
      return now ? whereEventsStand(storyOf(now, 0)) : {};
    } catch {
      return {};
    }
  });
  const now = $derived(events.length > 0 ? story.moment(story.branch.at(-1)?.id ?? null) : undefined);
  const today = $derived(todayIn(now));
  const isTimed = $derived(
    // Not that a surprise has a time.
    events.some((piece) => !isSecret(piece) && piece.plan?.starts.some((start) => "at_time" in start)),
  );
  const stateOf = ({ id }: Piece): EventState => states[id] ?? "not_started";
  const isRunning = (piece: Piece) => {
    const state = stateOf(piece);
    return typeof state === "object" && "running" in state;
  };

  const hasEnded = (piece: Piece) => stateOf(piece) !== "not_started" && !isRunning(piece);

  const told = $derived(now ? toldIn(now) : {});
  /** A secret that is over. If nobody told it, it can still begin again. */
  const isOut = (piece: Piece) =>
    !!piece.plan?.reveals && hasEnded(piece) && (!!told[piece.id] || versionsOf(piece.id, playing.memory.shown()).length > 0);

  /** Surprises that an AI made up for this story, and none of them is still to come. */
  const allOver = $derived.by(() => {
    const made = events.filter((piece) => isSurprise(story, piece));
    return made.length > 0 && made.every(hasEnded);
  });

  /** Spoilers that the user has chosen to look at. */
  let seen = $state<string[]>([]);
  let failed = $state(false);

  const isSecret = ({ spoiler, id }: Piece) => spoiler && !seen.includes(id);

  function line(piece: Piece): string {
    const state = stateOf(piece);
    const some = whenOf(piece);
    if (state === "not_started" && some) return `Comes by itself, ${WHEN[isSecret(piece) ? "some" : some].label.toLowerCase()}`;
    if (state === "not_started") {
      const times = isSecret(piece) || !piece.plan ? [] : planValue(piece.plan).starts;
      const planned = times.filter((start) => start.type === "time");
      const next = planned.find((start) => !isOver(start, today)) ?? planned[0];
      if (!next) return "Has not begun";
      if (isOver(next, today)) return `Has not begun, and day ${next.day} is over`;
      return `Planned for ${whenInStory(next)}`;
    }
    if ("running" in state) return "Happening now";
    const { outcome } = state.ended;
    const how = piece.plan?.outcomes.find(({ id }) => id === outcome)?.point.trim();
    return how && !isSecret(piece) ? `Over: ${how}` : "Over";
  }

  let wish = $state("");
  let when = $state<When>("some");
  let busy = $state(false);
  let unsaved = $state(false);
  let undo = $state<() => Promise<void>>();
  /** The last wish was saved, and no other has been begun since. */
  let waits = $state(false);
  /** The wish that is being written. The answer to a saving can get lost, and a second try
   * must not make another. */
  let writing = { about: "", as: crypto.randomUUID() };
  const { from, until } = $derived(WHEN[when]);
  /** Whose secret it is. Empty for none. */
  let about = $state("");
  const people = $derived(mayHaveSecrets(story));
  const whose = $derived(people.find(({ id }) => id === about));
  const hasNarrator = $derived(story.saved?.narrator.style !== "none");
  /** Whose secret waits here for them to be there. */
  const missing = (piece: Piece) => {
    const who = waitsFor(story, piece);
    return who && story.nameOf({ character: who });
  };

  async function save(change: () => Promise<void>) {
    if (busy) return;
    busy = true;
    unsaved = false;
    try {
      await change();
    } catch {
      unsaved = true;
    } finally {
      busy = false;
    }
  }
  const keep = () =>
    save(async () => {
      if (writing.about !== about) writing = { about, as: crypto.randomUUID() };
      await wishFor(story, wish, when, whose?.id, writing.as);
      writing = { about: "", as: crypto.randomUUID() };
      wish = "";
      about = "";
      undo = undefined;
      waits = true;
    });
  const remove = (piece: Piece) => save(async () => {
      undo = await takeOut(story, piece);
      waits = false;
    });
  const bringBack = () =>
    save(async () => {
      await undo?.();
      undo = undefined;
    });

  async function set(piece: Piece, change: EventStep) {
    if (!newest) return;
    failed = !(await addEvents(playing, newest, [{ event: piece.id, change }]));
  }
</script>

<section aria-label="Events">
  <TextArea
    label="What would you like to happen one day?"
    rows={2}
    maxlength={LONGEST}
    placeholder="Somebody from my past turns up."
    bind:value={wish}
  />
  {#if people.length > 0}
    <Select
      label="Is it a secret about somebody?"
      hint={whose && `Until it comes out only ${whose.name} ${hasNarrator ? "and the narrator know" : "knows"} it. Then whoever is there learns it.`}
      options={[{ value: "", label: "No, it just happens" }, ...people.map(({ id, name }) => ({ value: id, label: `About ${name}` }))]}
      bind:value={about}
    />
  {/if}
  <div class="when">
    <Segments
      label="Roughly when"
      options={Object.entries(WHEN).map(([value, { label }]) => ({ value: value as When, label }))}
      bind:value={when}
    />
    <p>Somewhere between {from} and {until} messages from now, when the moment fits. You aren’t told when.</p>
  </div>
  <div><Button look="main" disabled={!wish.trim() || !newest} {busy} onclick={keep}>Leave it to the story</Button></div>
  <p role="status">
    {#if unsaved}That could not be saved. Try it again.
    {:else if undo}Taken out. <Button small icon="undo" onclick={bringBack}>Undo</Button>
    {:else if waits && !wish}It waits now, under “What is planned”.{/if}
  </p>

  <SurpriseMe {playing} {allOver} />

  {#if events.length > 0}
    <h3>What is planned</h3>
    <p>It begins and ends by itself, or here by hand.</p>
    {#if isTimed}
      <p>
        {#if typeof today === "object"}
          In the story it is day {today.day}{today.part && `, ${dayParts[today.part].toLowerCase()}`}.
        {:else if today === "off"}
          The story doesn't keep track of its time, so what is planned for a time waits for you.
        {:else}
          The story hasn't said yet what day it is.
        {/if}
      </p>
    {/if}
    <div>
      {#each events as piece (piece.id)}
        <Row title={isSecret(piece) ? surpriseName(numbers.get(piece.id)) : titleOf(piece) || "Without a name"} line={line(piece)}>
          <div class="in">
            {#if isSecret(piece)}
              <p>It is marked as a spoiler, to be found out by playing.</p>
              <Button small icon="show" onclick={() => (seen = [...seen, piece.id])}>Show it anyway</Button>
            {:else}
              {#if piece.summary.trim()}<p>{piece.summary}</p>
              {:else if whenOf(piece)}<p>{piece.sections[0]?.text}</p>{/if}
              {#if piece.plan?.reveals}<p>A secret about {story.nameOf({ character: piece.plan.reveals.piece })}.</p>{/if}
              {#if isRunning(piece)}
                {#each piece.plan?.outcomes ?? [] as outcome (outcome.id)}
                  <Button small onclick={() => set(piece, { ended: { outcome: outcome.id } })}>
                    It ends: {outcome.point.trim() || "without a description"}
                  </Button>
                {/each}
                <Button small onclick={() => set(piece, { ended: { outcome: null } })}>It is over</Button>
              {:else if !isOut(piece)}
                {#if hasNothingToSay(piece)}<p>It can’t come out, because the secret is gone or no AI may read it.</p>
                {:else if missing(piece)}<p>It waits until {missing(piece)} is there.</p>{/if}
                <Button small disabled={!newest || hasNothingToSay(piece) || !!missing(piece)} onclick={() => set(piece, "started")}>Begin now</Button>
              {/if}
            {/if}
            {#if hasEnded(piece) && comesSomeTime(piece)}<WhatChanged {playing} event={piece.id} />{/if}
            {#if isOnlyHere(story, piece) && stateOf(piece) === "not_started"}
              <Button small icon="remove" onclick={() => remove(piece)}>Take it out</Button>
            {/if}
          </div>
        </Row>
      {/each}
    </div>
    <p role="status">{failed ? "That could not be saved. Try it again." : ""}</p>
  {/if}
</section>

<style>
  section,
  .when,
  .in {
    display: grid;
    gap: 10px;
  }
  section {
    grid-template-columns: minmax(0, 1fr);
  }
  .when,
  .in {
    justify-items: start;
  }
  .in {
    padding-bottom: 14px;
  }
  h3 {
    font: 600 16px/1.4 var(--ui);
  }
  p {
    color: var(--mut);
    font-size: 15px;
  }
  p:empty {
    display: none;
  }
</style>
