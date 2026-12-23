<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { storyLimits } from "../../../engine";
  import type { Firmness } from "../../../protocol/Firmness";
  import type { PlayerLimit } from "../../../protocol/PlayerLimit";
  import type { Wish } from "../../../protocol/Wish";
  import type { WishHint } from "../../../protocol/WishHint";
  import Button from "../../../ui/Button.svelte";
  import "../../../ui/control.css";
  import Icon from "../../../ui/Icon.svelte";
  import IconButton from "../../../ui/IconButton.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import Panel from "../../../ui/Panel.svelte";
  import Portrait from "../../../ui/Portrait.svelte";
  import Row from "../../../ui/Row.svelte";
  import SavedNote from "../../../ui/SavedNote.svelte";
  import Switch from "../../../ui/Switch.svelte";
  import TextArea from "../../../ui/TextArea.svelte";
  import { toast } from "../../../ui/toasts.svelte.ts";
  import UndoButton from "../../../ui/UndoButton.svelte";
  import { Models } from "../../ai/mine.svelte";
  import { address } from "../../shell/address";
  import type { Inside } from "../../shell/screens";
  import PageNotices from "../PageNotices.svelte";
  import { Pictures } from "../pictures.svelte";
  import { whyNot } from "../story/words";
  import { ThingPage } from "../thing.svelte";
  import HaveHints from "./HaveHints.svelte";
  import { type InStory, notThis, wishesInStories } from "./stories";

  let { data, persona: id }: Inside & { persona: string } = $props();

  // The shell makes a new screen for another persona.
  // svelte-ignore state_referenced_locally
  const page = new ThingPage(data, id);
  // svelte-ignore state_referenced_locally
  const pictures = new Pictures(data);
  // svelte-ignore state_referenced_locally
  const models = new Models(data);
  // svelte-ignore state_referenced_locally
  let problem = $state.raw(data.problem);
  let stories = $state.raw<readonly InStory[]>([]);
  let gone = false;

  onMount(() => {
    void page.open();
    return data.subscribe(() => (problem = data.problem));
  });
  onDestroy(() => {
    gone = true;
    models.close();
    void page.leave(location.hash === address.change(id));
    pictures.close();
  });

  // What was just typed goes into the store before the page can be closed.
  const hidden = () => document.visibilityState === "hidden" && void page.flush();
  const leaving = (event: BeforeUnloadEvent) => {
    if (!page.isAtRisk()) return;
    event.preventDefault();
    void page.flush();
  };

  const person = $derived(page.collection === "persona" ? page.person : undefined);
  $effect(() => pictures.want(person?.picture ?? null));

  // It may arrive from the server only later.
  const isHere = $derived(person !== undefined);
  $effect(() => {
    if (!isHere) return;
    void wishesInStories(data, untrack(() => person!)).then(
      (found) => gone || (stories = found),
      () => {}, // Then the page says nothing about stories.
    );
  });

  // Each place that can be typed in is a step of its own for Undo.
  const LIMITS = "limits";
  const WISHES = "wishes";
  const saveLimits = (limits: PlayerLimit[], at = "", typing = false) =>
    page.editPiece(id, `${LIMITS}/${at}`, { limits }, typing);
  const saveWishes = (wishes: Wish[], at = "", typing = false) =>
    page.editPiece(id, `${WISHES}/${at}`, { wishes }, typing);
  const lastIn = (part: string) => (page.changedAt?.startsWith(`${part}/`) ? page.changedAt : part);

  // Limits

  /** The page cannot take more than a record may hold. */
  const most = storyLimits();
  const groups = [
    { how: "never", title: "Never", line: "Must not happen.", add: "Add to “Never”" },
    { how: "rather_not", title: "Rather not", line: "Seldom, and only in passing.", add: "Add to “Rather not”" },
  ] as const;
  const limits = $derived(person?.limits ?? []);
  let limitLists = $state<Record<string, HTMLElement>>({});

  async function addLimit(firmness: Firmness) {
    const limit = { id: crypto.randomUUID(), text: "", firmness };
    saveLimits([...limits, limit]);
    await tick();
    limitLists[firmness]?.querySelector<HTMLElement>("li:last-child textarea")?.focus();
  }
  const typeLimit = (of: PlayerLimit, text: string) =>
    saveLimits(limits.map((one) => (one.id === of.id ? { ...one, text } : one)), of.id, true);

  // Wishes

  const wishes = $derived(person?.wishes ?? []);
  const doneIn = (wish: Wish) => stories.find((one) => one.wish === wish.id && one.done);
  const now = $derived(wishes.find((one) => one.on && !doneIn(one))?.id);
  let opened = $state<Record<string, boolean>>({});

  function lineOf(wish: Wish): string {
    if (!wish.on) return "Switched off";
    const done = doneIn(wish);
    if (done) return `The last hint has come up in “${done.name}”.`;
    const written = wish.hints.filter(({ text }) => text.trim()).length;
    const count = written
      ? `${written} ${written === 1 ? "hint" : "hints"}${wish.covered ? ", covered" : ""}`
      : "No hints yet";
    return `${wish.id === now ? "Now" : "Later"}. ${count}`;
  }

  const change = (wish: Wish, part: Partial<Wish>, at = "", typing = false) =>
    saveWishes(wishes.map((one) => (one.id === wish.id ? { ...one, ...part } : one)), at, typing);
  const typeHint = (wish: Wish, of: WishHint, text: string) =>
    change(wish, { hints: wish.hints.map((one) => (one.id === of.id ? { ...one, text } : one)) }, of.id, true);
  const hintOf = (text: string): WishHint => ({ id: crypto.randomUUID(), text });

  let making = $state(false);
  let fresh = $state("");
  let asking = $state(false);

  function add(hints: string[], covered: boolean) {
    const wish = { id: crypto.randomUUID(), text: fresh.trim(), on: true, covered, hints: hints.map(hintOf) };
    saveWishes([...wishes, wish]);
    opened = { [wish.id]: true };
    making = false;
    fresh = "";
  }

  async function stopIn(where: InStory) {
    const stopped = await notThis(data, where).catch(() => false);
    if (!stopped) return toast("That did not work. Try again.");
    stories = stories.filter((one) => one !== where);
    toast("It won’t come up in that story any more");
  }
</script>

<svelte:document onvisibilitychange={hidden} />
<svelte:window onbeforeunload={leaving} />

{#snippet undo(part: string, what: string)}
  <UndoButton at={lastIn(part)} last={page.changedAt} {what} onclick={() => page.undo()} />
{/snippet}

{#if page.state === "opening"}
  <p class="unseen" role="status">Opening it…</p>
{:else if page.state === "open" && person}
  <div class="page">
    <a class="back" href={address.change(id)}><Icon name="back" size={18} />{person.name || "Back"}</a>
    <header>
      <Portrait name={person.name} src={pictures.get(person.picture)} accent={person.accent ?? undefined} size="medium" />
      <div>
        <h1>Likes and limits</h1>
        <p class="lead">
          What you hope for in a story, and what you don’t want in it. Saved so only you can open it,
          and never part of anything you share.
        </p>
        <SavedNote waiting={page.waiting()} />
      </div>
    </header>
    <PageNotices {data} {page} {problem} {id} what="character" />
    {#if page.refused.has(id)}
      <Notice look="warning" title="Not saved">{whyNot(page.refused.get(id)!)}</Notice>
    {/if}

    <Panel icon="shield" title="Limits" line="Said openly to every AI that writes for you, in every request.">
      <div class="groups">
        {#each groups as { how, title, line, add: more } (how)}
          {const mine = $derived(limits.filter((one) => one.firmness === how))}
          <section aria-labelledby="{how}-title">
            <h3 id="{how}-title">{title}</h3>
            <p class="small">{line}</p>
            {#if mine.length}
              <ul bind:this={limitLists[how]}>
                {#each mine as limit, at (limit.id)}
                  <li>
                    <textarea
                      autocomplete="off"
                      class="control"
                      rows="1"
                      aria-label="{title}, {at + 1}"
                      maxlength={most.player_limit}
                      value={limit.text}
                      oninput={(event) => typeLimit(limit, event.currentTarget.value)}
                    ></textarea>
                    <IconButton
                      icon="remove"
                      label="Remove “{limit.text}”"
                      onclick={() => saveLimits(limits.filter((one) => one.id !== limit.id))}
                    />
                  </li>
                {/each}
              </ul>
            {/if}
            {#if limits.length < most.player_limits}
              <Button small icon="add" onclick={() => addLimit(how)}>{more}</Button>
            {/if}
          </section>
        {/each}
      </div>
      <div class="do">{@render undo(LIMITS, "your limits")}</div>
      <p class="note">
        This is a strong instruction and not a guarantee: an AI can still slip. Limits count for you,
        whichever of your characters you play. They don’t travel into somebody else’s story, so tell
        the host there.
      </p>
    </Panel>

    <Panel icon="heart" title="Secret wishes" line="No AI that writes is told the wish. Now and then one gets a small hint, and never why.">
      {#if wishes.length}
        <div>
          {#each wishes as wish (wish.id)}
            <Row
              title={wish.text.trim() || "A wish without words"}
              line={lineOf(wish)}
              bind:open={() => !!opened[wish.id], (to) => (opened[wish.id] = to)}
            >
              <div class="wish">
                <TextArea
                  label="Your wish"
                  rows={2}
                  maxlength={300}
                  bind:value={() => wish.text, (text) => change(wish, { text }, wish.id, true)}
                />
                {#if wish.covered}
                  <div class="cloth">
                    <Icon name="hide" size={22} />
                    <p>
                      <b>{wish.hints.length} hints, covered</b>
                      <span>They stay covered so that they can surprise you.</span>
                    </p>
                    <Button small onclick={() => change(wish, { covered: false })}>Look at them</Button>
                  </div>
                {:else}
                  <div class="hints">
                    <p class="small" id="hints-{wish.id}">
                      Hints, from faint to plain. The last one is the offer itself.
                    </p>
                    {#if wish.hints.length}
                      <ol aria-labelledby="hints-{wish.id}">
                        {#each wish.hints as hint, at (hint.id)}
                          <li>
                            <span aria-hidden="true">{at + 1}</span>
                            <textarea
                              autocomplete="off"
                              class="control"
                              rows="1"
                              aria-label="Hint {at + 1}"
                              maxlength={most.hint}
                              value={hint.text}
                              oninput={(event) => typeHint(wish, hint, event.currentTarget.value)}
                            ></textarea>
                            <IconButton
                              icon="remove"
                              label="Remove hint {at + 1}"
                              onclick={() =>
                                change(wish, { hints: wish.hints.filter((one) => one.id !== hint.id) })}
                            />
                          </li>
                        {/each}
                      </ol>
                    {/if}
                    <div class="do">
                      {#if wish.hints.length < most.hints}
                        <Button small icon="add" onclick={() => change(wish, { hints: [...wish.hints, hintOf("")] })}>
                          Add a hint
                        </Button>
                      {/if}
                      {#if wish.hints.length}
                        <Button small icon="hide" onclick={() => change(wish, { covered: true })}>Cover them</Button>
                      {/if}
                    </div>
                  </div>
                {/if}
                {#each stories.filter((one) => one.wish === wish.id && !one.done) as where (where.story)}
                  <div class="story">
                    <p>
                      <b>In “{where.name}”</b>
                      <span>Its hints come one at a time, with long pauses.</span>
                    </p>
                    <Button small aria-label="Not this, in “{where.name}”" onclick={() => stopIn(where)}>Not this</Button>
                  </div>
                {/each}
                <Switch label="Let this one come up" bind:checked={() => wish.on, (on) => change(wish, { on })} />
                <div class="do">
                  {#if wish.on && wish.id !== now}
                    <Button small icon="up" onclick={() => saveWishes([wish, ...wishes.filter((one) => one.id !== wish.id)])}>
                      Put it first
                    </Button>
                  {/if}
                  <Button small icon="remove" onclick={() => saveWishes(wishes.filter((one) => one.id !== wish.id))}>
                    Delete this wish
                  </Button>
                </div>
              </div>
            </Row>
          {/each}
        </div>
      {/if}
      <div class="do">{@render undo(WISHES, "your wishes")}</div>

      {#if making}
        <div class="new">
          <TextArea
            label="What do you wish for?"
            rows={2}
            maxlength={300}
            placeholder="Would like to be asked to dance"
            bind:value={fresh}
          />
          <p class="small">
            Three to six small hints lead there. Either you write them, or an AI does and you let them
            surprise you.
          </p>
          <div class="do">
            <Button look="main" icon="quill" disabled={!fresh.trim()} onclick={() => (asking = true)}>
              Have hints written
            </Button>
            <Button disabled={!fresh.trim()} onclick={() => add(["", "", ""], false)}>Write them myself</Button>
            <Button onclick={() => (making = false)}>Not now</Button>
          </div>
        </div>
      {:else}
        <div><Button icon="add" onclick={() => (making = true)}>Add a wish</Button></div>
      {/if}
      <ul class="facts">
        <li>One wish at a time in a story, from the top. A hint nobody takes up is let go.</li>
        <li>Your limits always win over a wish.</li>
        <li>Not in stories with several players: nothing of your wishes is used or sent there.</li>
        <li>Without a scene director, InnKeeper can’t tell whether you steer away. “Not this” always ends it.</li>
      </ul>
    </Panel>
  </div>
  <HaveHints bind:open={asking} {models} wish={fresh} {limits} onhints={(hints) => add(hints, true)} />
{:else if page.state !== "closed"}
  <div class="page">
    <h1>This does not open</h1>
    <p class="lead">
      {#if page.state === "absent"}The server does not answer. It opens here by itself once it arrives.
      {:else if page.state === "newer"}A newer InnKeeper wrote it. Load this page again to get the new version.
      {:else if page.state === "damaged"}What the server sent could not be opened. It may have been changed or damaged.
      {:else}It was deleted, or the link is from another account.{/if}
    </p>
    <div><Button href={address.collection}>Your collection</Button></div>
  </div>
{/if}

<style>
  .page { display: grid; gap: 22px; max-width: 760px; }
  .back { display: inline-flex; align-items: center; justify-self: start; gap: 6px; min-height: 44px; margin-bottom: -14px; color: var(--ink); font-weight: 600; text-decoration: none; }
  header { display: flex; align-items: center; gap: 18px; }
  .lead { max-width: 56ch; margin-top: 6px; color: var(--mut); }
  ul, ol { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
  li { min-width: 0; }
  ul:not(.facts) li, ol li { display: flex; align-items: center; gap: 8px; }
  .control { flex: 1; min-width: 0; }
  textarea { padding-block: 10px; line-height: 22px; field-sizing: content; resize: none; }
  .groups { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: 24px 28px; }
  .groups section { display: grid; justify-items: start; align-content: start; gap: 10px; min-width: 0; }
  .groups ul { width: 100%; }
  h3 { margin: 0; font-size: 19px; }
  h3 + .small { margin-top: -10px; }
  .note, .small, .facts { color: var(--mut); font-size: 15px; line-height: 1.45; }
  .facts { gap: 6px; margin-top: 4px; padding-left: 18px; list-style: disc; }
  .wish, .new, .hints { display: grid; gap: 14px; }
  .hints { gap: 10px; }
  .new { padding: 16px; border-radius: var(--r-big); background: var(--soft); }
  .do { display: flex; flex-wrap: wrap; gap: 8px; }
  .do:not(:has(*)) { display: none; }
  ol span { flex: none; width: 1.2em; color: var(--mut); font-weight: 600; text-align: right; }
  .cloth, .story { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 13px; padding: 12px 14px; border-radius: var(--r-big); }
  .cloth { background: repeating-linear-gradient(90deg, var(--soft) 0 22px, color-mix(in srgb, var(--soft) 88%, var(--ink)) 34px, var(--soft) 46px); }
  .story { background: var(--soft); }
  .cloth > :global(svg) { flex: none; }
  .cloth p, .story p { flex: 1 1 200px; font-size: 15px; line-height: 1.4; }
  .cloth b, .story b, .cloth span, .story span { display: block; }
  .cloth b { font: 700 19px/1.25 var(--head); }
  @media (max-width: 640px) {
    header { align-items: flex-start; }
  }
</style>
