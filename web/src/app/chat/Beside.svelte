<script lang="ts">
  import { type Snippet, tick, untrack } from "svelte";
  import type { Audience } from "../../protocol/Audience";
  import type { MessageReader } from "../../protocol/MessageReader";
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import Agreed from "../../ui/Agreed.svelte";
  import BesideBox from "../../ui/BesideBox.svelte";
  import Button from "../../ui/Button.svelte";
  import type { Speaker as Shown } from "../../ui/cast";
  import Dialog from "../../ui/Dialog.svelte";
  import { holdEnd } from "../../ui/end";
  import Fold from "../../ui/Fold.svelte";
  import Icon from "../../ui/Icon.svelte";
  import Portrait from "../../ui/Portrait.svelte";
  import StoryNote from "../../ui/StoryNote.svelte";
  import WishLine from "../../ui/WishLine.svelte";
  import WriteTabs from "../../ui/WriteTabs.svelte";
  import { type inSteps, ownOf } from "./groups";
  import type { Playing } from "./playing.svelte";
  import { isPerson, speakerId } from "./story.svelte";

  type Step = ReturnType<typeof inSteps>[number];
  type Props = {
    playing: Playing;
    open: boolean;
    /** Along the side, where there is room for it. */
    side: boolean;
    /** What was said about the story, the oldest first. */
    steps: readonly Step[];
    /** Those of one step, as they stand anywhere else. */
    line: Snippet<[Step]>;
    /** What becomes of the answer, and what went wrong with it. */
    state?: Snippet;
    /** The line of the story that a talk came after. Undefined where that is covered. */
    cameAfter: (first: SavedMessage) => { id: string; words: string } | undefined;
    onshow: (id: string) => void;
    /** Who is in the scene and written by an AI. */
    people: readonly Shown[];
    narrator: boolean;
    readerKey: (reader: MessageReader) => string;
    readerOf: (key: string) => MessageReader;
    nameOf: (key: string) => string;
    /** Somebody outside this browser is in the story too. */
    shared: boolean;
    /** Null for whoever fits. */
    ongo: (who: Audience | null) => void;
  };
  let { playing, open = $bindable(), side, steps, line, state: how, cameAfter, onshow, people, narrator, readerKey, readerOf, nameOf, shared, ongo }: Props = $props();
  const { story } = $derived(playing);

  /** More of them come with a button. */
  const STEP = 30;
  let most = $state(STEP);
  /** Talks that are over, by the lines they came to. */
  const over = $derived(playing.putAway);
  const away = $derived(new Set([...over.values()].flat()));
  const isAway = (step: Step) => !step.covered && step.lines.every(({ id }) => away.has(id));
  const stays = $derived(steps.filter((step) => !isAway(step)));
  const shown = $derived(stays.slice(-most));
  /** What was said before the lines that it came to. */
  function talkBefore(step: Step): readonly Step[] {
    const ids = step.covered ? undefined : over.get(step.lines[0]!.id);
    return ids ? steps.filter((one) => isAway(one) && one.lines.some(({ id }) => ids.includes(id))) : [];
  }

  const talk = $derived(playing.talkedOver);
  const own = $derived(story.saved ? ownOf(story.saved) : new Set<string>());
  const isOwn = ({ from }: SavedMessage) => isPerson(from) && own.has(from.persona);
  /** What goes along by itself: the last thing the user said in this talk. */
  const mine = $derived(talk.findLast(isOwn));
  /** What was picked for it while that is being saved. Another save, or somebody new in the
   * scene, would otherwise put back what stood there before for a moment. */
  let pressed = $state.raw<{ id: string; reader?: string; standing?: boolean }>();
  const shows = $derived(pressed && pressed.id === mine?.id ? pressed : undefined);
  const reader = $derived(shows?.reader ?? readerKey(playing.readsNext));
  /** What the AI says the talk came to. It goes along in place of all of it. */
  const agreed = $derived(playing.agreement);
  const covered = $derived(new Set(steps.flatMap((one) => (one.covered ? one.lines.map(({ id }) => id) : []))));
  const held = $derived(
    story.branch.filter((one) => isOwn(one) && !one.hidden && one.out_of_character?.standing && !covered.has(one.id) && one.id !== mine?.id),
  );
  const hears = (key: string) => {
    if (key === "outside") return "Nobody in the story hears it";
    if (key === "everyone") return narrator ? "The narrator and everybody in the scene hear it" : "Everybody in the scene hears it";
    return `Only ${key === "narrator" ? "the narrator" : nameOf(key)} hears it`;
  };

  /** Whether all that was changed here could be saved. Going on waits for it. */
  let saved = Promise.resolve(true);
  async function first(its: Promise<boolean>) {
    const before = saved;
    const all = (async () => (await its) && (await before))();
    saved = all;
    await all;
    // It shows what is stored again, also where something could not be saved.
    if (saved === all) saved = Promise.resolve(true);
  }
  async function press(what: { reader?: string; standing?: boolean }, save: () => Promise<boolean>) {
    if (!mine) return;
    const now = { ...shows, id: mine.id, ...what };
    pressed = now;
    await first(save());
    if (pressed === now) pressed = undefined;
  }

  /** All of this talk goes the same way: the answer as well as what it answers. */
  function tell(key: string) {
    playing.picked = key;
    const its = talk.filter((one) => isOwn(one) || one.from === "outside").map(({ id }) => id);
    void press({ reader: key }, () => story.regard(its, { reader: readerOf(key) }));
  }
  function keep(id: string, standing: boolean) {
    void press({ standing }, () => story.regard([id], { standing }));
  }

  /** Whom the user picked to go on. Nobody yet, or "anyone". */
  let picked = $state<string>();
  const fits = $derived(playing.afterTalk(agreed?.reader ?? readerOf(reader)));
  const goes = $derived(picked ?? (fits ? speakerId(fits) : "anyone"));
  const face = $derived(people.find(({ id }) => id === goes));
  // Another answer can name somebody else.
  const last = $derived(talk.at(-1)?.id);
  $effect(() => {
    void last;
    untrack(() => (picked = undefined));
  });

  const goesOn = (key: string): Audience | null => (key === "anyone" ? null : key === "narrator" ? key : { character: key });
  function pick(key: string) {
    picked = key;
    playing.tellWhoGoesOn(goesOn(key) ?? undefined);
  }

  const isBusy = $derived(playing.isBusyBeside);
  /** What it says before it is pressed, with the last word that goes along. */
  const goesAlong = $derived.by(() => {
    const words = playing.beside.trim();
    const short = words.length > 18 ? `${words.slice(0, 17).trimEnd()}…` : words;
    return words ? `Say “${short}” and go on` : "Go on with the story";
  });
  let isGoing = false;
  async function go() {
    if (isGoing) return;
    const who = goesOn(goes);
    isGoing = true;
    // What was picked or changed goes first.
    const isSaved = await saved.finally(() => (isGoing = false));
    if (!isSaved || !open) return;
    open = false;
    ongo(who);
  }

  let end = $state<HTMLElement>();
  /** Whether the end is on the screen, before more of the answer arrives. */
  let isThere = true;
  $effect.pre(() => {
    void playing.writing?.text;
    const box = untrack(() => end)?.parentElement;
    isThere = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 60;
  });
  $effect(() => {
    void playing.writing?.text;
    if (isThere) end?.scrollIntoView({ block: "end" });
  });
  $effect(() => (end?.parentElement ? holdEnd(end.parentElement) : undefined));
  // The newest is what one comes for, and what one has just said.
  $effect(() => {
    void [last, end];
    void tick().then(() => end?.scrollIntoView({ block: "end" }));
  });
</script>

<Dialog title="Beside the story" {side} beside bind:open>
  {#if open}
    <p class="lead">
      You{shared ? ", the others" : ""} and an AI outside the story.
      {#if !mine}{hears(reader)}{reader === "outside" ? "." : ", once the story goes on."}{/if}
    </p>
    {#if held.length > 0}
      <section aria-label="Always holds">
        <h3>Always holds</h3>
        {#each held as one (one.id)}
          <WishLine
            line={one.text}
            label={one.text}
            to={hears(readerKey(one.out_of_character!.reader))}
            onchange={(text) => void first(story.edit(one.id, text))}
            onremove={() => void first(story.regard([one.id], { standing: false }))}
          />
        {/each}
      </section>
    {/if}
    {#if stays.length > shown.length}
      <div><Button small look="plain" onclick={() => (most += STEP)}>Show earlier</Button></div>
    {/if}
    {#if shown.length > 0}
      <ol aria-label="What was said about the story">
        {#each shown as step, index (step.id)}
          {const place = $derived(step.covered ? undefined : cameAfter(step.lines[0]!))}
          {const before = $derived(index > 0 ? shown[index - 1] : undefined)}
          {const same = $derived(before && !before.covered && cameAfter(before.lines[0]!)?.id === place?.id)}
          <li>
            {#if place && !same}
              <button
                type="button"
                class="after"
                onclick={() => {
                  open = false;
                  onshow(place.id);
                }}><span>After {place.words}</span></button
              >
            {/if}
            {const talkedOver = $derived(talkBefore(step))}
            {#if talkedOver.length > 0}
              <div class="over">
                <Fold title="The talk before it" count={talkedOver.length}>
                  <div class="past">
                    {#each talkedOver as one (one.id)}{@render line(one)}{/each}
                  </div>
                </Fold>
              </div>
            {/if}
            {@render line(step)}
            {#if talkedOver.length > 0}
              <div class="again">
                <span>No AI reads the talk before it. If you open it again, all of it is read in place of this, also lines you hid yourself.</span>
                <Button small look="plain" disabled={isBusy} onclick={() => void playing.reopen(step.lines[0]!)}>Open it again</Button>
              </div>
            {/if}
          </li>
        {/each}
      </ol>
    {:else}
      <p class="lead">Nothing has been said here yet. Ask what you missed, or wish for something.</p>
    {/if}
    {#if playing.first}
      <StoryNote
        text="{nameOf(speakerId(playing.first))} finishes in the story first."
        action={{ label: "Stop that reply", onclick: () => void playing.stop() }}
      />
    {/if}
    {@render how?.()}
    {#if agreed && !isBusy}
      <Agreed
        alone
        lines={agreed.lines}
        onchange={(text, at) => playing.agreeOn({ lines: agreed.lines.with(at, text) })}
        onremove={(at) => playing.agreeOn({ lines: agreed.lines.filter((_, index) => index !== at) })}
        bind:reader={() => readerKey(agreed.reader), (key) => playing.agreeOn({ reader: readerOf(key) })}
        {people}
        {narrator}
        bind:lasts={() => agreed.standing, (standing) => playing.agreeOn({ standing })}
      />
    {:else if mine && !isBusy}
      <Agreed
        lines={[mine.text]}
        onchange={(text) => void first(story.edit(mine.id, text))}
        bind:reader={() => reader, tell}
        {people}
        {narrator}
        bind:lasts={
          () => shows?.standing ?? mine.out_of_character?.standing ?? false,
          (standing) => keep(mine.id, standing)
        }
      />
    {/if}
    <span bind:this={end}></span>
  {/if}
  {#snippet actions()}
    <div class="foot">
      <WriteTabs beside playing={story.persona?.name} suggests={!shared} onchange={() => (open = false)} />
      <BesideBox bind:text={playing.beside} busy={isBusy} onsend={() => void playing.sendBeside(readerOf(reader))} />
      {#if talk.length > 0}
        <div class="go">
          <Button look="main" icon="play" disabled={isBusy} onclick={go}>{goesAlong}</Button>
          <label>
            {#if face}<Portrait name={face.name} src={face.src} accent={face.accent} size="tiny" />
            {:else}<Icon name={goes === "narrator" ? "quill" : "people"} size={20} />{/if}
            <span class="unseen">Who goes next</span>
            <select bind:value={() => goes, pick}>
              <option value="anyone">Whoever fits goes next</option>
              {#if narrator}<option value="narrator">Narrator goes next</option>{/if}
              {#each people as { id, name } (id)}<option value={id}>{name} goes next</option>{/each}
            </select>
          </label>
        </div>
      {/if}
    </div>
  {/snippet}
</Dialog>

<style>
  .lead {
    color: var(--mut);
    line-height: 1.4;
  }
  h3 {
    color: var(--mut);
    font: 600 13.5px/1.4 var(--ui);
  }
  ol {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
  .after {
    max-width: 100%;
    min-height: 32px;
    margin-bottom: 4px;
    color: var(--mut);
    font-size: 13.5px;
    text-align: left;
  }
  .after span {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .over {
    margin-bottom: 8px;
  }
  .past {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
  .again {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 10px;
    margin-top: 4px;
    color: var(--mut);
    font-size: 13.5px;
  }
  .foot {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    flex: 1 0 100%;
    gap: 8px;
  }
  .go {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
  }
  .go > :global(:first-child) {
    flex: 1 1 auto;
  }
  label {
    display: flex;
    flex: 1 1 auto;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  select {
    flex: 1;
    min-width: 0;
    height: 44px;
    border: 0;
    background: var(--drawer);
    color: var(--ink);
    font-size: 15px;
    font-weight: 600;
    text-overflow: ellipsis;
  }
</style>
