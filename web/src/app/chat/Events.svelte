<script lang="ts">
  import { whereEventsStand } from "../../engine";
  import type { EventState } from "../../protocol/EventState";
  import type { EventStep } from "../../protocol/EventStep";
  import type { Piece } from "../../protocol/Piece";
  import Button from "../../ui/Button.svelte";
  import Row from "../../ui/Row.svelte";
  import { dayParts, isOver, whenInStory } from "../../ui/plan";
  import { planValue } from "../characters/story/values";
  import { addEvents, eventsIn, todayIn } from "./happens";
  import type { Playing } from "./playing.svelte";
  import { storyOf } from "./scene";

  let { playing }: { playing: Playing } = $props();
  const { story } = $derived(playing);
  const events = $derived(eventsIn(story));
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
    events.some(({ plan }) => plan?.starts.some((start) => "at_time" in start)),
  );
  const stateOf = ({ id }: Piece): EventState => states[id] ?? "not_started";
  const isRunning = (piece: Piece) => {
    const state = stateOf(piece);
    return typeof state === "object" && "running" in state;
  };

  /** Spoilers that the user has chosen to look at. */
  let seen = $state<string[]>([]);
  let failed = $state(false);

  const isSecret = ({ spoiler, id }: Piece) => spoiler && !seen.includes(id);

  function line(piece: Piece): string {
    const state = stateOf(piece);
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

  async function set(piece: Piece, change: EventStep) {
    if (!newest) return;
    failed = !(await addEvents(playing, newest, [{ event: piece.id, change }]));
  }
</script>

{#if events.length > 0}
  <section>
    <h3>Events</h3>
    <p>What you planned for this story. They begin and end by themselves, or here by hand.</p>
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
      {#each events as piece, at (piece.id)}
        <Row title={isSecret(piece) ? `A surprise (${at + 1})` : piece.name || "Without a name"} line={line(piece)}>
          <div class="in">
            {#if isSecret(piece)}
              <p>It is marked as a spoiler, to be found out by playing.</p>
              <Button small icon="show" onclick={() => (seen = [...seen, piece.id])}>Show it anyway</Button>
            {:else}
              {#if piece.summary.trim()}<p>{piece.summary}</p>{/if}
              {#if isRunning(piece)}
                {#each piece.plan?.outcomes ?? [] as outcome (outcome.id)}
                  <Button small onclick={() => set(piece, { ended: { outcome: outcome.id } })}>
                    It ends: {outcome.point.trim() || "without a description"}
                  </Button>
                {/each}
                <Button small onclick={() => set(piece, { ended: { outcome: null } })}>It is over</Button>
              {:else}
                <Button small disabled={!newest} onclick={() => set(piece, "started")}>Begin now</Button>
              {/if}
            {/if}
          </div>
        </Row>
      {/each}
    </div>
    <p role="status">{failed ? "That could not be saved. Try it again." : ""}</p>
  </section>
{/if}

<style>
  section,
  .in {
    display: grid;
    gap: 10px;
  }
  .in {
    justify-items: start;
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
