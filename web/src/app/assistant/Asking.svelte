<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Shown from "../characters/Shown.svelte";
  import { NAME } from "./name";
  import type { Talk } from "./talk.svelte";

  let { talk }: { talk: Talk } = $props();
  const id = $props.id();

  const question = $derived(talk.question);
  const service = $derived(question?.choice.service ?? "");
  const stories = $derived(question?.things.filter(({ collection }) => collection === "chat") ?? []);
  const holdsOthers = $derived(
    question?.things.some(({ collection }) => ["chat", "scene", "lorebook"].includes(collection)) ?? false,
  );
</script>

{#if question}
  <div class="asking" data-asking role="group" aria-labelledby="{id}-ask">
    <p id="{id}-ask" role="alert">
      {#if question.onlyNames}
        {NAME} wants to tell {service} the names and lines of these:
      {:else}
        {NAME} wants to read this{holdsOthers ? ", and the names of what is in it," : ""} and send it
        to {service}:
      {/if}
    </p>
    <ul>
      {#each question.things as thing (thing.id)}
        <li><Shown text={thing.name || "Without a name"} /></li>
      {/each}
    </ul>
    <p class="why">
      {#if question.newReader && stories.length}
        {service} was never allowed to read {stories.length > 1 ? "these stories" : "this story"}. If
        you let it, it may read {stories.length > 1 ? "them and their chats" : "the story and its chat"}
        from now on, also to play.
      {:else if question.newReader}
        It is or may be part of a story that {service} may not read. If you let it, that counts for
        this conversation.
      {:else}
        This conversation holds text that somebody else or an AI may have written, and such text can
        hold tricks. So {NAME} asks each time.
      {/if}
    </p>
    <div class="buttons">
      <Button small onclick={() => talk.reply(false)}>Not now</Button>
      <Button small look="main" onclick={() => talk.reply(true)}>
        {question.onlyNames ? "Tell it" : "Let it read"}
      </Button>
    </div>
  </div>
{/if}

<style>
  .asking {
    display: grid;
    gap: 10px;
    padding: 14px;
    border: 1.5px solid var(--edge);
    border-left: 4px solid var(--brass);
    border-radius: var(--r);
    background: var(--panel);
  }
  ul {
    display: grid;
    gap: 2px;
    max-height: 30dvh;
    overflow-y: auto;
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .why {
    color: var(--mut);
    font-size: 14px;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
