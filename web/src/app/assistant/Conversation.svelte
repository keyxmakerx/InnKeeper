<script lang="ts">
  import { tick } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Icon from "../../ui/Icon.svelte";
  import type { Pictures } from "../characters/pictures.svelte";
  import Shown from "../characters/Shown.svelte";
  import type { Screen } from "../shell/address";
  import { address } from "../shell/address";
  import Asking from "./Asking.svelte";
  import DraftCard from "./DraftCard.svelte";
  import FoundList from "./FoundList.svelte";
  import { ideasFor } from "./links";
  import { NAME } from "./name";
  import { opener } from "./opener.svelte";
  import PublishedList from "./PublishedList.svelte";
  import type { Talk } from "./talk.svelte";

  type Props = { talk: Talk; pictures: Pictures; screen: Screen };
  let { talk, pictures, screen }: Props = $props();

  /** On a phone it covers the page that a link leads to. */
  const visited = () => {
    if (matchMedia("(max-width: 640px)").matches) opener.open = false;
  };

  let page: HTMLElement;
  // A question comes into view as it is asked. Otherwise the answer is read from
  // its beginning, so what the person wrote last stays at the top.
  $effect(() => {
    const asked = talk.question !== null || talk.taken !== null;
    void [talk.said.length, talk.busy];
    void tick().then(() => {
      if (asked) page?.querySelector("[data-asking]")?.scrollIntoView({ block: "nearest" });
      else [...(page?.querySelectorAll(".mine") ?? [])].at(-1)?.scrollIntoView({ block: "start" });
    });
  });
</script>

<div class="talk" bind:this={page}>
  {#if !talk.said.length}
    <p>
      I can find things, explain how something works, and write drafts with you. Nothing changes until
      you keep it, and this conversation is not saved.
    </p>
    {#if talk.choice}
      <p>
        {talk.choice.service} gets what you write here. It may also read your characters and lore,
        except those from a story that it may not read.
      </p>
      <div class="starts">
        {#each ideasFor(screen) as { icon, text } (text)}
          <button type="button" onclick={() => talk.send(text)}><Icon name={icon} />{text}</button>
        {/each}
      </div>
    {/if}
  {/if}
  {#if !talk.choice && talk.isReady}
    <p>
      I need an AI to answer. <a href={address.services} onclick={visited}>Choose one in AI services</a>.
    </p>
  {/if}
  {#each talk.said as one (one.id)}
    {#if one.from === "person"}
      <p class="mine"><span class="unseen">You: </span>{one.text}</p>
    {:else if one.text || one.found.length || one.published.length || one.links.length || one.drafts.length}
      <div class="answer">
        {#if one.text}<p><span class="unseen">{NAME}: </span><Shown text={one.text} /></p>{/if}
        {#if one.found.length}
          <FoundList {talk} {pictures} found={one.found} onvisit={visited} />
        {/if}
        {#if one.published.length}<PublishedList published={one.published} onvisit={visited} />{/if}
        {#each one.drafts as draft (draft.ref)}
          <DraftCard {talk} {pictures} {draft} onvisit={visited} />
        {/each}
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
  <Asking {talk} />
  <p class="state" role="status">
    {#if talk.busy && !talk.question && talk.taken === null}{NAME} is thinking…{:else}{talk.problem}{/if}
  </p>
</div>

<style>
  .talk,
  .answer {
    display: grid;
    gap: 14px;
  }
  .talk p {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .talk > p:not(.mine, .state) {
    white-space: normal;
  }
  .mine {
    scroll-margin-top: 8px;
    justify-self: end;
    max-width: 84%;
    padding: 9px 14px;
    border-radius: 16px 16px 5px;
    background: var(--yours);
    color: var(--onyours);
  }
  .starts {
    display: grid;
    gap: 8px;
  }
  .starts button {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 50px;
    padding: 6px 14px;
    border: 1.5px solid transparent;
    border-radius: var(--r);
    background: var(--knob);
    box-shadow: var(--low);
    font-weight: 600;
    text-align: left;
  }
  .starts button:hover {
    background: var(--knob-over);
  }
  .starts :global(svg) {
    flex: none;
    color: var(--mut);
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
  .state:empty {
    display: none;
  }
</style>
