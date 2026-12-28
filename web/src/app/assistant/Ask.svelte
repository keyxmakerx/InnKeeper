<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import Button from "../../ui/Button.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import ModelTag from "../../ui/ModelTag.svelte";
  import Select from "../../ui/Select.svelte";
  import { labelOf, type Models } from "../ai/mine.svelte";
  import { NAME } from "./name";
  import { opener } from "./opener.svelte";
  import type { Talk } from "./talk.svelte";

  let { talk, models }: { talk: Talk; models: Models } = $props();

  // With a keyboard on screen, Enter is for a new line.
  const typing = new MediaQuery("(hover: hover) and (pointer: fine)");
  let text = $state("");
  let choosing = $state(false);
  const keyOf = (one: (typeof models.choices)[number]) => JSON.stringify(one.ref);

  // A page asked for something. What the person has begun to write stays.
  $effect(() => {
    const { ages } = opener;
    if (!ages) return;
    opener.ages = undefined;
    void talk.wordsForAges(ages).then((words) => (text = text.trim() ? `${text.trimEnd()}\n${words}` : words));
  });

  /** What a page wrote into the box last. */
  let given = "";
  $effect(() => {
    const { words } = opener;
    if (!words) return;
    opener.words = undefined;
    // Pressed again, it takes the place of what it wrote before.
    const mine = (given && text.includes(given) ? text.replace(given, () => "") : text).trim();
    given = words;
    text = mine ? `${mine}\n${words}` : words;
  });

  async function send() {
    if (!text.trim() || talk.busy || !talk.choice) return;
    const from = given;
    const sent = talk.send(text, undefined, false, from);
    text = given = "";
    const back = await sent;
    // Unless something else was written in the meantime.
    if (back && !text) [text, given] = [back, from];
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
  <div class="box">
    <textarea
      autocomplete="off"
      bind:value={text}
      rows="1"
      aria-label="Ask {NAME}"
      placeholder="Ask, or say what to write"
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
  {#if !talk.choice && models.ready && models.choices.length > 0}
    <Select
      label="Which AI answers here"
      hint="The one you picked for {NAME} is not there. Nothing goes to another by itself."
      options={[
        { value: "", label: "Pick another", disabled: true },
        ...models.choices.map((one) => ({ value: keyOf(one), label: labelOf(one) })),
      ]}
      bind:value={() => "", pick}
    />
  {/if}
  {#if talk.choice}
    <div class="goes">
      <!-- Which AI gets what is written here. -->
      <span>Goes to</span>
      {#if models.choices.length > 1 && !talk.busy}
        <ModelTag model={talk.choice.name} who={NAME} onclick={() => (choosing = !choosing)} />
      {:else}
        <ModelTag model={talk.choice.name} who={NAME} />
      {/if}
      <span>at {talk.choice.service}</span>
      {#if talk.said.length}
        <!-- Without it the line could wrap differently, and everything above would move. -->
        <button type="button" class={["word", { away: talk.busy }]} disabled={talk.busy} onclick={() => talk.startOver()}>Start over</button>
      {/if}
      {#if talk.plain}
        <span>This AI can only talk and write drafts. It cannot look things up.</span>
      {/if}
    </div>
    {#if choosing && !talk.busy}
      <Select
        label="Which AI answers here"
        options={models.choices.map((one) => ({ value: keyOf(one), label: labelOf(one) }))}
        bind:value={() => keyOf(talk.choice!), pick}
      />
    {/if}
  {/if}
</form>

<style>
  form {
    display: grid;
    gap: 8px;
  }
  .goes {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 8px;
    color: var(--mut);
    font-size: 14px;
    overflow-wrap: anywhere;
  }
  .word {
    min-height: 30px;
    margin-left: auto;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .away {
    visibility: hidden;
  }
  .box {
    display: flex;
    align-items: flex-end;
    gap: 6px;
    padding: 4px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r);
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
    max-height: 26svh;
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
