<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Shown from "../characters/Shown.svelte";
  import type { Told } from "./circle";
  import { NAME } from "./name";
  import type { Talk } from "./talk.svelte";

  let { talk }: { talk: Talk } = $props();
  const id = $props.id();

  const question = $derived(talk.question);
  const service = $derived(question?.choice.service ?? "");
  const stories = $derived(question?.things.filter(({ collection }) => collection === "chat") ?? []);
  const isOfLevels = $derived(question?.things.some(({ collection }) => collection === "level" || collection === "close") ?? false);
  const holdsOthers = $derived(question?.things.some(({ collection }) => collection === "lorebook") ?? false);
  const listed = new Intl.ListFormat("en");
  const some = (count: number, one: string, many: string) => (count ? [`${count} ${count === 1 ? one : many}`] : []);
  /** What a story or a scene brings along. */
  const toldOf = (id: string) => question?.circles?.find(({ place }) => place.id === id);
  const inIt = ({ people, books, hasMap, hasChat }: Told) =>
    listed.format([...some(people, "person", "people"), ...some(books, "lorebook", "lorebooks"), ...(hasMap ? ["the map"] : []), ...(hasChat ? ["the chat"] : [])]);
  const scenes = $derived(question?.circles?.filter(({ place }) => place.collection === "scene") ?? []);
</script>

{#if question}
  <div data-asking role="group" aria-labelledby="{id}-ask"><Notice look="warning"><div class="asking">
    <p id="{id}-ask" role="alert">
      {#if question.asksOthers}
        {service} may not read {question.things.length > 1 ? "these stories" : "this story"} yet. The others in
        {question.things.length > 1 ? "them" : "it"} have to agree first:
      {:else if question.onlyNames}
        {NAME} wants to tell {service} the names and lines of these:
      {:else}
        {NAME} wants to read this{question.circles ? " and everything in it" : holdsOthers ? ", and the names of what is in it," : ""} and send it
        to {service}:
      {/if}
    </p>
    <ul>
      {#each question.things as thing (thing.id)}
        {const told = $derived(toldOf(thing.id))}
        <li>
          <Shown text={talk.drafts.nameOf(thing) || "Without a name"} />
          {#if told}
            {#if told.names.length > told.fresh.length}
              <details>
                <summary>{inIt(told)}</summary>
                <Shown text={listed.format(told.names)} />
              </details>
            {:else if inIt(told)}<p class="in">{inIt(told)}</p>{/if}
            {#if told.fresh.length}
              <p class="in">{service} may not read these yet: <Shown text={listed.format(told.fresh)} /></p>
            {/if}
          {/if}
        </li>
      {/each}
    </ul>
    {#if question.circles}
      <p class="why">
        {scenes.length ? `What you add later is asked about if ${service} may not read it yet.` : "Also what you add later."}
        What is hidden, and what no AI may read, stays out.
      </p>
    {/if}
    <p class="why">
      {#if question.asksOthers}
        They are asked while you have the story open. Until everybody has said yes, {NAME} reads nothing of it
        with {service}.
      {:else if question.newReader && stories.length}
        {service} was never allowed to read {stories.length > 1 ? "these stories" : "this story"}. If
        you let it, it may read {stories.length > 1 ? "them and their chats" : "the story and its chat"}
        from now on, also to play.
      {:else if question.newReader && isOfLevels && question.things.length === 1}
        It can tell what you like in stories. {NAME} sends only what you ask about. If you let it,
        that counts for this conversation.
      {:else if question.newReader}
        It may hold something from a story that {service} may not read. If you let it, that counts for
        this conversation.
      {:else if question.circles}
        This conversation holds text that somebody else or an AI may have written, and such text can
        hold tricks. After your yes {NAME} no longer asks about anything in {question.circles.length > 1 ? "these" : "it"}.
      {:else}
        This conversation holds text that somebody else or an AI may have written, and such text can
        hold tricks. So {NAME} asks each time.
      {/if}
    </p>
    <div class="buttons">
      <Button small onclick={() => talk.reply(false)}>Not now</Button>
      <Button small onclick={() => talk.reply(true)}>
        {question.asksOthers ? "Ask them" : question.onlyNames ? "Tell it" : "Let it read"}
      </Button>
    </div>
  </div></Notice></div>
{:else if talk.taken !== null}
  <div data-asking role="group" aria-labelledby="{id}-on"><Notice look="warning"><div class="asking">
    <p id="{id}-on" role="alert">
      This answer has taken about {talk.taken.toLocaleString("en", { maximumSignificantDigits: 2 })}
      tokens so far, and {NAME} is not done. Go on?
    </p>
    <p class="why">
      Many AI services charge by the token. If you stop, what is on the screen stays.
    </p>
    <div class="buttons">
      <Button small onclick={() => talk.reply(false)}>Stop here</Button>
      <Button small onclick={() => talk.reply(true)}>Go on</Button>
    </div>
  </div></Notice></div>
{/if}

<style>
  .asking {
    display: grid;
    gap: 10px;
  }
  ul {
    display: grid;
    gap: 2px;
    max-height: 30svh;
    overflow-y: auto;
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .why,
  .in,
  details {
    font-size: 14px;
  }
  .in,
  details {
    font-weight: 400;
  }
  summary {
    min-height: 32px;
    align-content: center;
    cursor: pointer;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
