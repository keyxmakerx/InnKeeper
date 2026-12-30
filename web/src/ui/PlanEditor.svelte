<script lang="ts">
  import "./control.css";
  import { type Snippet, tick } from "svelte";
  import Button from "./Button.svelte";
  import Choice from "./Choice.svelte";
  import IconButton from "./IconButton.svelte";
  import NumberField from "./NumberField.svelte";
  import {
    dayParts,
    isDayPart,
    isOver,
    type OutcomeValue,
    type PlanValue,
    type StartValue,
    type Today,
    whenInStory,
  } from "./plan";
  import Switch from "./Switch.svelte";
  import WordsField from "./WordsField.svelte";

  type Props = {
    value: PlanValue;
    /** The other events of this story, for "after another event". */
    events: readonly { id: string; name: string }[];
    /** When it is in the story now. Leave it out where there is no story yet. */
    today?: Today | undefined;
    /** The most ways to start, and the most ways to end. */
    limit?: number;
    /** `at` is "when" or "ends", for `UndoButton`. */
    onchange: (value: PlanValue, at: "when" | "ends", typing: boolean) => void;
    undo?: Snippet<[at: "when" | "ends", name: string]>;
  };

  let { value, events, today, limit = Infinity, onchange, undo }: Props = $props();

  const MESSAGES = 100_000;
  const DAYS = 9_999;
  type AtTime = StartValue & { type: "time" };
  const now = $derived(typeof today === "object" ? today : undefined);
  /** The way to start whose day is counted from today, until the editor is closed. It is
      stored as the day that it comes to. */
  let counted = $state<number>();

  const dayWays = $derived([
    { value: "on", label: "On day" },
    ...(now && now.day < DAYS ? [{ value: "in", label: "In so many days" }] : []),
    { value: "every", label: "Every day" },
  ]);
  const dayWay = (start: AtTime, index: number) =>
    start.day === undefined ? "every" : counted === index && now ? "in" : "on";
  function setDayWay(index: number, start: AtTime, way: string) {
    counted = way === "in" ? index : undefined;
    if (way !== "every") {
      setStart(index, { ...start, day: way === "in" ? now!.day + 1 : (start.day ?? now?.day ?? 1) });
      return;
    }
    const starts = value.starts.map((one, at) =>
      at === index ? { type: "time" as const, time: start.time || "evening" } : one,
    );
    // Once would not be every day.
    onchange({ ...value, starts, again: value.again ?? 1 }, "when", false);
  }

  const timeWays = (start: AtTime) => [
    ...(start.day === undefined ? [] : [{ value: "", label: "Any time" }]),
    ...Object.entries(dayParts).map(([value, label]) => ({ value, label })),
    { value: "clock", label: "On the clock" },
  ];
  const timeWay = ({ time }: AtTime) => (!time || isDayPart(time) ? time : "clock");
  let when: HTMLElement;
  let ends: HTMLElement;

  const fresh: Record<Exclude<StartValue["type"], "sometime">, () => StartValue> = {
    messages: () => ({ type: "messages", messages: 20 }),
    words: () => ({ type: "words", words: [] }),
    chance: () => ({ type: "chance", percent: 5 }),
    time: () => ({ type: "time", day: Math.min(DAYS, (now?.day ?? 1) + 1), time: "evening" }),
    event: () => ({ type: "event", event: events[0]?.id ?? "" }),
    reached: () => ({ type: "reached", point: "", watched: true }),
  };
  const ways: { type: keyof typeof fresh; label: string }[] = [
    { type: "reached", label: "Something happens" },
    { type: "time", label: "Time in the story" },
    { type: "words", label: "Someone says" },
    { type: "messages", label: "Messages" },
    { type: "chance", label: "Chance" },
    { type: "event", label: "Another event" },
  ];

  /** The last box in the list that was just added to. */
  async function focusLast(list: HTMLElement) {
    await tick();
    list.querySelector<HTMLElement>("li:last-child :is(input, select)")?.focus();
  }
  async function focusAdd(list: HTMLElement) {
    await tick();
    list.querySelector<HTMLElement>(".add button")?.focus();
  }

  const setStart = (index: number, start: StartValue, typing = false) =>
    onchange(
      { ...value, starts: value.starts.map((one, at) => (at === index ? start : one)) },
      "when",
      typing,
    );
  const setOutcome = (id: string, part: Partial<OutcomeValue>, typing = false) =>
    onchange(
      {
        ...value,
        outcomes: value.outcomes.map((one) => (one.id === id ? { ...one, ...part } : one)),
      },
      "ends",
      typing,
    );
</script>

<section bind:this={when} aria-label="When it starts">
  <div class="top"><h3>When</h3>{@render undo?.("when", "when it starts")}</div>
  <p class="mut">
    {#if value.starts.length > 1}Any one of these starts it.
    {:else if !value.starts.length}Nothing starts it yet, except you.{/if}
    You can always start it by hand.
  </p>
  <ul>
    {#each value.starts as start, index (index)}
      <li>
        <div class="what">
          {#if start.type === "messages"}
            After
            <NumberField
              label="Messages before it starts"
              value={start.messages}
              max={MESSAGES}
              onchange={(messages) => setStart(index, { ...start, messages })}
            />
            messages
          {:else if start.type === "chance"}
            A
            <NumberField
              label="Chance out of 100"
              value={start.percent}
              max={100}
              onchange={(percent) => setStart(index, { ...start, percent })}
            />
            in 100 chance with each message
          {:else if start.type === "words"}
            <WordsField
              label="Someone says"
              hint=""
              bind:words={() => start.words, (words) => setStart(index, { ...start, words })}
            />
          {:else if start.type === "time"}
            <div class="time">
              <Choice
                aria-label="On which day"
                options={dayWays}
                bind:value={() => dayWay(start, index), (way) => setDayWay(index, start, way)}
              />
              {#if start.day !== undefined}
                {#if now && dayWay(start, index) === "in"}
                  <NumberField
                    label="Days from today"
                    value={Math.max(0, start.day - now.day)}
                    min={0}
                    max={DAYS - now.day}
                    onchange={(days) => setStart(index, { ...start, day: now.day + days })}
                  />
                {:else}
                  <NumberField
                    label="Day of the story"
                    value={start.day}
                    max={DAYS}
                    onchange={(day) => setStart(index, { ...start, day })}
                  />
                {/if}
              {/if}
              <Choice
                aria-label="At what time"
                options={timeWays(start)}
                bind:value={
                  () => timeWay(start),
                  (time) => setStart(index, { ...start, time: time === "clock" ? "21:00" : time })
                }
              />
              {#if timeWay(start) === "clock"}
                <input
                  autocomplete="off"
                  class="control"
                  type="time"
                  aria-label="Time on the clock"
                  value={start.time}
                  onchange={(event) => {
                    const time = event.currentTarget.value.slice(0, 5);
                    if (time) setStart(index, { ...start, time });
                    else event.currentTarget.value = start.time;
                  }}
                />
              {/if}
            </div>
            <p class="mut">
              {#if isOver(start, today)}
                Day {start.day} is over in this story, so this won't start it. You still can, by hand.
              {:else if today === "off"}
                This story doesn't keep track of its time, so this can't start it. “Show time and place”, under “Turns and
                settings”, turns that on.
              {:else if today === "unknown"}
                The story hasn't said yet what day it is. This waits until it does, in words like “Day 3, evening”.
              {:else if now}
                Today is day {now.day}{now.part && `, ${dayParts[now.part].toLowerCase()}`}.
                {start.day === undefined
                  ? "It starts once a day, from the next time on."
                  : `This is ${whenInStory(start)}. If the story skips past it, it starts right then.`}
              {:else}
                Day 1 is the opening. If the story skips past the time, it starts right then.
              {/if}
            </p>
          {:else if start.type === "sometime"}
            <p>Some time, by itself. You aren’t told when.</p>
          {:else if start.type === "event"}
            <span>When this event ends</span>
            <Choice
              aria-label="The event that ends"
              options={[
                ...(events.some(({ id }) => id === start.event)
                  ? []
                  : [{ value: start.event, label: "An event that is no longer here" }]),
                ...events.map(({ id, name }) => ({ value: id, label: name })),
              ]}
              bind:value={() => start.event, (event) => setStart(index, { ...start, event })}
            />
          {:else}
            <input
              autocomplete="off"
              class="control"
              aria-label="What has to happen"
              placeholder="Someone goes upstairs alone"
              value={start.point}
              oninput={(event) =>
                setStart(index, { ...start, point: event.currentTarget.value }, true)}
            />
            <Switch
              look="box"
              label="Watch for it"
              hint="Needs a scene director in the story. It is asked along with its other questions."
              bind:checked={() => start.watched, (watched) => setStart(index, { ...start, watched })}
            />
          {/if}
        </div>
        <IconButton
          icon="close"
          label="Remove this way to start"
          onclick={() => {
            counted = undefined;
            onchange(
              { ...value, starts: value.starts.filter((_, at) => at !== index) },
              "when",
              false,
            );
            focusAdd(when);
          }}
        />
      </li>
    {/each}
  </ul>
  {#if value.starts.length < limit}
    <div class="add">
      <span>Add</span>
      {#each ways as { type, label } (type)}
        {#if type !== "event" || events.length}
          <Button
            small
            icon="add"
            onclick={() => {
              onchange({ ...value, starts: [...value.starts, fresh[type]()] }, "when", false);
              focusLast(when);
            }}>{label}</Button
          >
        {/if}
      {/each}
    </div>
  {/if}
</section>

<section bind:this={ends} aria-label="How it ends">
  <div class="top"><h3>How it can end</h3>{@render undo?.("ends", "how it ends")}</div>
  <ul>
    {#each value.outcomes as outcome (outcome.id)}
      <li>
        <div class="what">
          <input
            autocomplete="off"
            class="control"
            aria-label="What happens"
            placeholder="They find the door open"
            value={outcome.point}
            oninput={(event) => setOutcome(outcome.id, { point: event.currentTarget.value }, true)}
          />
          <input
            autocomplete="off"
            class="control"
            aria-label="What is remembered"
            placeholder="Remembered as the same words"
            value={outcome.fact}
            oninput={(event) => setOutcome(outcome.id, { fact: event.currentTarget.value }, true)}
          />
          <Switch
            look="box"
            label="Watch for it"
            bind:checked={
              () => outcome.watched, (watched) => setOutcome(outcome.id, { watched })
            }
          />
          <Switch
            look="box"
            label="Only the narrator remembers it"
            bind:checked={
              () => outcome.unnoticed, (unnoticed) => setOutcome(outcome.id, { unnoticed })
            }
          />
        </div>
        <IconButton
          icon="close"
          label="Remove {outcome.point.trim() || 'this ending'}"
          onclick={() => {
            onchange(
              { ...value, outcomes: value.outcomes.filter(({ id }) => id !== outcome.id) },
              "ends",
              false,
            );
            focusAdd(ends);
          }}
        />
      </li>
    {/each}
  </ul>
  {#if value.outcomes.length < limit}
    <div class="add">
      <Button
        small
        icon="add"
        onclick={() => {
          const outcome: OutcomeValue = {
            id: crypto.randomUUID(),
            point: "",
            watched: true,
            fact: "",
            unnoticed: false,
          };
          onchange({ ...value, outcomes: [...value.outcomes, outcome] }, "ends", false);
          focusLast(ends);
        }}>Add an ending</Button
      >
    </div>
  {/if}
  <div class="line">
    <Switch
      look="box"
      label="Ends by itself"
      bind:checked={
        () => value.lasts !== undefined,
        (on) => onchange({ ...value, lasts: on ? 12 : undefined }, "ends", false)
      }
    />
    {#if value.lasts !== undefined}
      <span>
        after
        <NumberField
          label="Messages until it ends"
          value={value.lasts}
          max={MESSAGES}
          onchange={(lasts) => onchange({ ...value, lasts }, "ends", false)}
        />
        messages
      </span>
    {/if}
  </div>
  <div class="line">
    <Switch
      look="box"
      label="Can happen again"
      bind:checked={
        () => value.again !== undefined,
        (on) => onchange({ ...value, again: on ? 40 : undefined }, "ends", false)
      }
    />
    {#if value.again !== undefined}
      <span>
        after
        <NumberField
          label="Messages before it can happen again"
          value={value.again}
          max={MESSAGES}
          onchange={(again) => onchange({ ...value, again }, "ends", false)}
        />
        messages
      </span>
    {/if}
  </div>
</section>

<style>
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 7px;
  }
  section + section {
    margin-top: 22px;
  }
  .top,
  .add,
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
  }
  .add,
  .line {
    padding-left: 15px;
  }
  .add {
    gap: 6px;
  }
  .line {
    min-height: 44px;
  }
  .add span,
  .mut {
    color: var(--mut);
    font-size: 14px;
  }
  h3 {
    margin: 0;
    color: var(--voice, var(--acc));
    font: 700 19px/1.25 var(--head);
  }
  ul {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
  }
  li {
    display: flex;
    align-items: flex-start;
    gap: 4px;
    padding: 6px 4px 6px 12px;
    border-radius: var(--r);
    background: linear-gradient(90deg, color-mix(in srgb, var(--gold) 22%, var(--soft)), var(--soft) 40%);
  }
  .what {
    display: flex;
    flex: 1;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    min-width: 0;
    min-height: 36px;
  }
  .time {
    display: flex;
    flex: 1 1 100%;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
  }
  .time > input {
    width: auto;
    min-height: 34px;
  }
  /* A whole line for what is written, half a line for the rest. */
  .what > .control {
    min-height: 38px;
  }
  .what :global(.choice) {
    flex: 1 1 200px;
  }
  .what :global(.row) {
    padding: 3px 0;
  }
  .add :global(button) {
    border-style: dashed;
  }
  .add :global(button:hover) {
    border-style: solid;
  }
</style>
