<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import Button from "../../ui/Button.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import Select from "../../ui/Select.svelte";
  import type { Models } from "../ai/mine.svelte";
  import { NAME } from "./name";
  import type { Talk } from "./talk.svelte";

  let { talk, models }: { talk: Talk; models: Models } = $props();

  // With a keyboard on screen, Enter is for a new line.
  const typing = new MediaQuery("(hover: hover) and (pointer: fine)");
  let text = $state("");
  let choosing = $state(false);
  const keyOf = (one: (typeof models.choices)[number]) => JSON.stringify(one.ref);

  function send() {
    if (!text.trim() || talk.busy || !talk.choice) return;
    void talk.send(text);
    text = "";
  }
  function pick(key: string | undefined) {
    const choice = models.choices.find((one) => keyOf(one) === key);
    if (choice) talk.use(choice.ref);
    choosing = false;
  }
</script>

<form
  onsubmit={(event) => {
    event.preventDefault();
    send();
  }}
>
  {#if talk.choice}
    {#if choosing}
      <Select
        label="Which AI answers here"
        options={models.choices.map((one) => ({ value: keyOf(one), label: `${one.name}, ${one.service}` }))}
        bind:value={() => keyOf(talk.choice!), pick}
      />
    {/if}
    <div class="goes">
      <span>
        Goes to {talk.choice.name} at {talk.choice.service}.
        {#if talk.plain}This AI can only talk, and cannot look things up.{/if}
      </span>
      {#if models.choices.length > 1 && !choosing}
        <button type="button" class="word" disabled={talk.busy} onclick={() => (choosing = true)}>Use another</button>
      {/if}
    </div>
  {/if}
  <div class="box">
    <textarea
      bind:value={text}
      rows="1"
      aria-label="Ask {NAME}"
      placeholder="Find or ask something"
      disabled={!talk.choice}
      onkeydown={(event) => {
        if (event.key !== "Enter" || event.shiftKey || event.isComposing || !typing.current) return;
        event.preventDefault();
        send();
      }}
    ></textarea>
    {#if talk.busy}
      <IconButton icon="stop" label="Stop" onclick={() => talk.stop()} />
    {:else}
      <Button type="submit" look="main" small aria-disabled={!text.trim()}>Ask</Button>
    {/if}
  </div>
</form>

<style>
  form {
    display: grid;
    gap: 8px;
  }
  .goes {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 12px;
    color: var(--mut);
    font-size: 14px;
    overflow-wrap: anywhere;
  }
  .word {
    min-height: 28px;
    color: var(--acc);
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .box {
    display: flex;
    align-items: flex-end;
    gap: 6px;
    padding: 4px;
    border: 1.5px solid var(--edge);
    border-radius: 9px;
    background: var(--panel);
  }
  .box:has(textarea:focus) {
    border-color: var(--acc);
    outline: 1.5px solid var(--acc);
  }
  textarea {
    field-sizing: content;
    flex: 1;
    min-width: 0;
    min-height: 36px;
    max-height: 26dvh;
    padding: 6px 8px;
    border: 0;
    outline: 0;
    background: none;
    resize: none;
  }
  @media (max-width: 640px) {
    .word,
    textarea {
      min-height: 44px;
    }
    textarea {
      padding-block: 10px;
    }
  }
</style>
