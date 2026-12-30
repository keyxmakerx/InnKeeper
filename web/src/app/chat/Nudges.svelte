<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import { LONGEST_OWN, MOST_OWN, nudges, withOwn, withoutOwn } from "./nudges";
  import type { Playing, Push } from "./playing.svelte";

  type Props = {
    playing: Playing;
    open: boolean;
    /** One was picked, and the page is about to say so. */
    onpick: () => void;
  };
  let { playing, open = $bindable(), onpick }: Props = $props();

  const { story } = $derived(playing);
  const own = $derived(story.saved?.nudges ?? []);
  let text = $state("");

  function press(push: Push) {
    onpick();
    playing.push = push;
    open = false;
  }
  async function add(event: SubmitEvent) {
    event.preventDefault();
    const words = text.trim();
    if (!words) return;
    // It counts at once, and not only from when it is saved for later.
    press({ own: words });
    if (await story.trySave([], (now) => withOwn(now, words))) text = "";
  }
  async function remove(one: string) {
    if (!(await story.trySave([], (now) => withoutOwn(now, one)))) return;
    toast("The nudge is removed", () => void story.trySave([], (now) => withOwn(now, one)));
  }
</script>

<Dialog title="Nudge the next reply" side bind:open>
  <p>It counts for one reply. Whoever speaks next is told, and you see only what comes of it.</p>
  <div class="all">
    {#each nudges as { nudge, label } (nudge)}
      <Button small onclick={() => press({ nudge })}>{label}</Button>
    {/each}
    {#each own as one (one)}
      <Button small onclick={() => press({ own: one })}>{one}</Button>
    {/each}
  </div>
  <h3>Your own</h3>
  {#if own.length > 0}
    <ul>
      {#each own as one (one)}
        <li>
          <span>{one}</span>
          <IconButton icon="remove" label="Remove “{one}”" onclick={() => remove(one)} />
        </li>
      {/each}
    </ul>
  {/if}
  {#if own.length < MOST_OWN}
    <form onsubmit={add}>
      <TextField
        label="Add one"
        hint="Such as “Somebody tells a joke”. The AI that writes the reply reads it."
        maxlength={LONGEST_OWN}
        autocomplete="off"
        bind:value={text}
      />
      <Button type="submit">Add and use</Button>
    </form>
  {/if}
</Dialog>

<style>
  p {
    color: var(--mut);
    font-size: 15px;
  }
  .all {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 16px 0 24px;
  }
  h3 {
    font: 600 16px/1.4 var(--ui);
  }
  ul {
    margin: 8px 0 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 8px;
    align-items: center;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
    overflow-wrap: anywhere;
  }
  form {
    display: grid;
    gap: 10px;
    justify-items: start;
    margin-top: 14px;
  }
  form > :global(:first-child) {
    width: 100%;
  }
</style>
