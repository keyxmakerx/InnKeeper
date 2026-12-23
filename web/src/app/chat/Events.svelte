<script lang="ts">
  import { whereEventsStand } from "../../engine";
  import type { EventState } from "../../protocol/EventState";
  import type { EventStep } from "../../protocol/EventStep";
  import type { Piece } from "../../protocol/Piece";
  import Button from "../../ui/Button.svelte";
  import Row from "../../ui/Row.svelte";
  import { addEvents, eventsIn } from "./happens";
  import type { Playing } from "./playing.svelte";
  import { storyOf } from "./scene";

  let { playing }: { playing: Playing } = $props();
  const { story } = $derived(playing);
  const events = $derived(eventsIn(story));
  const newest = $derived(story.branch.findLast(({ hidden }) => !hidden));
  const states = $derived.by(() => {
    const moment = events.length > 0 ? story.moment(story.branch.at(-1)?.id ?? null) : undefined;
    try {
      return moment ? whereEventsStand(storyOf(moment, 0)) : {};
    } catch {
      return {};
    }
  });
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
    if (state === "not_started") return "Has not begun";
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
