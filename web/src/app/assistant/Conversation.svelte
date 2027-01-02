<script lang="ts">
  import { tick } from "svelte";
  import Button from "../../ui/Button.svelte";
  import { holdEnd } from "../../ui/end";
  import Icon from "../../ui/Icon.svelte";
  import type { Pictures } from "../characters/pictures.svelte";
  import Shown from "../characters/Shown.svelte";
  import type { Screen } from "../shell/address";
  import { address } from "../shell/address";
  import Asking from "./Asking.svelte";
  import ClearCard from "./ClearCard.svelte";
  import DraftCard from "./DraftCard.svelte";
  import type { Draft } from "./drafts.svelte";
  import MapCard from "./MapCard.svelte";
  import FoundList from "./FoundList.svelte";
  import type { Handover } from "./handover.svelte";
  import HandoverLine from "./HandoverLine.svelte";
  import { AGES, ideasFor, type Idea as Start, labelForAges } from "./links";
  import MissingLine from "./MissingLine.svelte";
  import { NAME } from "./name";
  import { type Idea, moreFor } from "./more";
  import { opener } from "./opener.svelte";
  import PublishedList from "./PublishedList.svelte";
  import type { Said, Talk } from "./talk.svelte";
  import { wordsFor } from "./waiting";
  import WhoYouAre from "./WhoYouAre.svelte";

  type Props = { talk: Talk; pictures: Pictures; handover: Handover; screen: Screen };
  let { talk, pictures, handover, screen }: Props = $props();

  /** On a phone it covers the page that a link leads to. */
  const visited = () => {
    if (matchMedia("(max-width: 640px)").matches) opener.open = false;
  };

  /** Who in the open story or scene has no age. */
  let ageless = $state.raw<string[]>([]);
  $effect(() => {
    let isOver = false;
    void [talk.busy, talk.changes];
    void talk.lackAges(screen).then((those) => !isOver && (ageless = those.map(({ name }) => name)));
    return () => (isOver = true);
  });
  // Last, because it comes a moment later than the others and must not move them.
  const starts: (Start & { label?: string })[] = $derived([...ideasFor(screen), ...(ageless.length ? [{ ...AGES, label: labelForAges(ageless) }] : [])]);

  const uid = $props.id();
  let page: HTMLElement;
  /** What the person wrote, each with its answers. */
  const exchanges = $derived.by(() => {
    const all: { id: number; said: Said[] }[] = [];
    for (const one of talk.said) {
      if (one.from === "person" || !all.length) all.push({ id: one.id, said: [one] });
      else all.at(-1)!.said.push(one);
    }
    return all;
  });

  /** What stands on the page of a new story has no card here. One line leads there, where
   * something of it was written last. */
  const lineOf = (draft: Draft) => {
    const scene = handover.pageOf(draft);
    if (!scene) return undefined;
    const all = [...talk.said.flatMap(({ drafts }) => drafts), ...talk.coming];
    const isLast = draft === all.findLast((one) => handover.pageOf(one) === scene);
    return { scene, isLast };
  };

  /** Nothing if the AI has a question of its own with answers to press. */
  const more = $derived.by(() => {
    const said = exchanges.at(-1)?.said ?? [];
    if (said.at(-1)?.answers.length) return undefined;
    // With a scene also its people, who were drafted before.
    return moreFor(said.flatMap(({ drafts }) => drafts).flatMap((one) => [one, ...talk.drafts.peopleOf(one).flatMap(({ draft }) => draft ?? [])]));
  });
  /** The question that the person opened, until the next answer. */
  let asks = $state<Idea>();
  $effect(() => {
    void talk.said;
    asks = undefined;
  });
  const listed = new Intl.ListFormat("en");

  // It scrolls once, as the person writes something: that goes to the top, and the answer
  // fills the room below. After that nothing moves by itself.
  const asked = $derived(talk.said.findLast(({ from }) => from === "person")?.id ?? 0);
  let latest = 0;
  $effect(() => {
    if (asked <= latest) return;
    latest = asked;
    void tick().then(() => [...(page?.querySelectorAll(".mine") ?? [])].at(-1)?.scrollIntoView({ block: "start" }));
  });

  // The start page is read from its top.
  const hasBegun = $derived(talk.said.length > 0);
  $effect(() => (hasBegun ? holdEnd(page.parentElement!, page) : undefined));

  /** Keeper asks something further down. */
  let isBelow = $state(false);
  const question = () => page.querySelector("[data-asking]");
  $effect(() => {
    void [talk.question, talk.taken];
    isBelow = false;
    const one = question();
    if (!one) return;
    const watch = new IntersectionObserver(([now]) => {
      isBelow = !!now && !now.isIntersecting && now.boundingClientRect.top > (now.rootBounds?.top ?? 0);
    });
    watch.observe(one);
    return () => watch.disconnect();
  });

  let now = $state(0);
  $effect(() => {
    if (!talk.waiting) return;
    now = Date.now();
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });
  const long = $derived(talk.waiting && talk.choice && wordsFor(talk.waiting, now, talk.choice.service));

  $effect(() => {
    talk.isInSight = (draft) => {
      const card = page.querySelector(`[data-draft="${draft.ref}"]`)?.getBoundingClientRect();
      const window = page.parentElement!.getBoundingClientRect();
      return !!card?.height && card.bottom > window.top && card.top < window.bottom;
    };
  });
</script>

<div class="talk" bind:this={page}>
  {#if !talk.said.length}
    <p>
      I can find things, explain how something works, and write drafts with you. Nothing changes until
      you keep it. This conversation is kept, locked like all you write, until you press “Start over”.
    </p>
    {#if talk.choice}
      <p>
        {talk.choice.service} gets what you write here. It may also read your characters and lore,
        except those from a story that it may not read.
      </p>
      {@render ideas()}
    {/if}
  {/if}
  {#if !talk.choice && talk.isReady}
    <p>
      I need an AI to answer. <a href={address.services} onclick={visited}>Choose one in AI services</a>.
    </p>
  {/if}
  {#each exchanges as { id, said } (id)}
    <div class={["exchange", { now: id === exchanges.at(-1)!.id }]}>
      {#each said as one (one.id)}
        {const cards = $derived(one === talk.said.at(-1) ? [...one.drafts, ...talk.coming] : one.drafts)}
        {#if one.from === "person"}
          <p class="mine"><b class="who">You</b> {one.text}</p>
        {:else if one.text || one.found.length || one.published.length || one.links.length || cards.length || one.clearings.length || one.maps.length}
          <div class="answer">
            {#if one.text}<p><b class="who">{NAME}</b> <Shown text={one.text} /></p>{/if}
            {#if one.found.length}
              <FoundList {talk} {pictures} found={one.found} onvisit={visited} />
            {/if}
            {#if one.published.length}<PublishedList published={one.published} onvisit={visited} />{/if}
            {#each cards as draft (draft)}
              {const line = $derived(lineOf(draft))}
              {#if !line}
                <div data-draft={draft.ref}><DraftCard {talk} {pictures} {draft} onvisit={visited} /></div>
              {:else if line.isLast}<HandoverLine scene={line.scene} onopen={() => handover.open(line.scene)} />{/if}
            {/each}
            {#each one.clearings as card, at (at)}
              <ClearCard {talk} data={talk.data} {card} onvisit={visited} />
            {/each}
            {#each one.maps as card (card)}<MapCard {card} />{/each}
            {#if one.answers.length && one === talk.said.at(-1) && !talk.busy}
              <div class="ideas" role="group" aria-label="Answers to choose from">
                {#each one.answers as answer (answer)}
                  <Button small onclick={() => talk.press(answer)}><Shown text={answer} /></Button>
                {/each}
              </div>
            {/if}
            {#if one.links.length}
              <div class="ideas">
                {#each one.links as { label, href } (href)}
                  <Button small {href} onclick={visited}>{label}</Button>
                {/each}
              </div>
            {/if}
          </div>
        {/if}
      {/each}
      {#if id === exchanges.at(-1)!.id}{@render end()}{/if}
    </div>
  {:else}{@render end()}{/each}
  {#if isBelow}
    <div class="below">
      <Button small look="main" onclick={() => question()?.scrollIntoView({ block: "nearest" })}>{NAME} asks you something</Button>
    </div>
  {/if}
</div>

{#snippet ideas()}
  <div class="starts">
    {#each starts as { icon, text, label = text } (text)}
      <button type="button" onclick={() => talk.send(text)}><Icon name={icon} /><Shown text={label} /></button>
    {/each}
  </div>
  <!-- Last, because it comes a moment later than the others and must not move them. -->
  <MissingLine {talk} {screen} />
{/snippet}

{#snippet end()}
  <Asking {talk} />
  <p class="state" role="status">
    {#if talk.busy && !talk.question && talk.taken === null}{long || `${NAME} is thinking…`}{:else}{talk.problem}{/if}
  </p>
  {#if talk.hasRest && !talk.busy}
    <p class="state">What was finished is here. Anything after that is missing.</p>
    {#if talk.choice}
      <div class="ideas">
        <Button small look="main" onclick={() => talk.goOn()}>Go on with the rest</Button>
      </div>
    {/if}
  {/if}
  <!-- Last, and only once the answer is there, so that it pushes nothing away. -->
  {#if talk.choice && talk.said.length && !talk.busy}
    {#if talk.needsWords}
      <p class="state">
        Nothing is deleted by a yes alone. Write what should go, such as “delete the copies”, and you get a card to choose from.
      </p>
    {/if}
    {#if talk.notKept}
      <p class="state">
        {`${talk.notKept === "deleted" ? "Something that this was about was deleted" : "This is about a story with others"}, so the conversation is gone when this page closes.`}
      </p>
    {/if}
    {#if more}
      <section aria-labelledby="{uid}-more">
        <h3 id="{uid}-more">Anything to add to <Shown text={listed.format(more.names)} />?</h3>
        <div class="ideas">
          {#each more.ideas as idea (idea.label)}
            <Button
              small
              icon={idea.icon}
              {...(idea.asksWho ? { "aria-expanded": !!asks } : {})}
              onclick={() => (idea.asksWho ? (asks = asks ? undefined : idea) : talk.addMore(idea, more.refs))}
            >
              {idea.label}
            </Button>
          {/each}
        </div>
        {#if asks}
          <WhoYouAre of={listed.format(more.names)} onsay={(answer) => asks && talk.addMore(asks, more.refs, answer)} />
        {/if}
      </section>
    {/if}
    <section aria-labelledby="{uid}-else">
      <h3 id="{uid}-else">Ask for something else</h3>
      {@render ideas()}
    </section>
  {/if}
{/snippet}

<style>
  .talk,
  .exchange,
  .answer {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 14px;
  }
  /* Room for the answer from the start, so what the person wrote can go to the top at once
     and stay there, however short the answer turns out. */
  .now {
    min-height: 100cqh;
  }
  /* Always there, or the end of the page would move as it comes and goes. */
  .now .state {
    min-height: 1.5em;
  }
  .below {
    position: sticky;
    bottom: 0;
    justify-self: center;
  }
  .talk p {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .talk > p:not(.state) {
    white-space: normal;
  }
  .mine {
    scroll-margin-top: 8px;
  }
  /* The name begins the line, as in a story. */
  .who {
    margin-right: 0.25em;
    color: var(--acc);
    font: 700 1.04em / 1 var(--head);
  }
  .mine .who {
    color: var(--ink);
  }
  section {
    margin-top: 10px;
  }
  h3 {
    margin-bottom: 4px;
    font: 700 19px / 1.2 var(--head);
  }
  .starts {
    display: grid;
  }
  .starts button {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 46px;
    margin-inline: -8px;
    padding: 6px 8px;
    border-radius: var(--r);
    text-align: left;
  }
  .starts button:hover {
    background: var(--soft);
  }
  .starts :global(svg) {
    flex: none;
  }
  .ideas {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .state {
    color: var(--mut);
    font-style: italic;
  }
</style>
