<script lang="ts">
  import { onDestroy } from "svelte";
  import Button from "../../ui/Button.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Panel from "../../ui/Panel.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import WayBack from "../../ui/WayBack.svelte";
  import { address } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import { LONGEST_TIRED, MOST_TIRED, Tired, WHY_NOT } from "./tired.svelte";

  let { data }: Inside = $props();

  // svelte-ignore state_referenced_locally
  const tired = new Tired(data);
  onDestroy(() => tired.close());

  let typed = $state("");
  let problem = $state<string>();
  function add() {
    const why = tired.add(typed);
    problem = why && WHY_NOT[why];
    if (!why) typed = "";
  }
  function remove(words: string) {
    const at = tired.phrases.indexOf(words);
    tired.remove(words);
    toast(`“${words}” may be said again`, () => void tired.add(words, at));
  }
</script>

{#if tired.ready}
  <div class="page">
    <WayBack label="Settings" href={address.settings} />
    <header>
      <h1>Words you’re tired of</h1>
      <p class="lead">
        When somebody in a story opens with one of these, InnKeeper cuts it before you see it. In all
        your stories, whichever AI writes.
      </p>
    </header>
    {#if tired.unsaved}
      <Notice look="problem">The last change could not be saved. It is gone when you leave.</Notice>
    {/if}

    <Panel title="Not again" line={tired.phrases.length ? `${tired.phrases.length} of ${MOST_TIRED}` : undefined}>
      {#if tired.phrases.length}
        <ul class="all">
          {#each tired.phrases as one (one)}
            <li><span>“{one}”</span><IconButton icon="remove" label="Take out “{one}”" onclick={() => remove(one)} /></li>
          {/each}
        </ul>
      {:else}
        <p class="none">Nothing here yet. Press a reply and choose “Not again”.</p>
      {/if}
      <form
        onsubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <TextField
          label="Add words"
          placeholder="Such as: well, well"
          autocomplete="off"
          maxlength={LONGEST_TIRED}
          error={problem}
          bind:value={() => typed, (text) => {
            typed = text;
            problem = undefined;
          }}
        />
        <Button type="submit" icon="add">Add</Button>
      </form>
    </Panel>

    <Panel title="How it works">
      <ul class="how">
        <li>Only words that somebody opens with, up to the first sign: “For you? I’ve got ten.” becomes “I’ve got ten.” In the middle of a sentence they stay.</li>
        <li>Words that stand alone go only if the same character speaks on: “For you?” She grins. “I’ve got ten.” becomes: She grins. “I’ve got ten.” If nothing more is said, they stay.</li>
        <li>What you write yourself is never touched, and replies that are there already stay as they are.</li>
        <li>Press a reply to see what was cut from it. That is forgotten once the page is loaded again.</li>
        <li>Whoever runs this server can’t read this list, and nobody you play with sees it.</li>
      </ul>
    </Panel>
  </div>
{:else}
  <p class="unseen" role="status">Opening it…</p>
{/if}

<style>
  .page { display: grid; gap: 20px; max-width: 760px; }
  .lead { max-width: 56ch; margin-top: 6px; color: var(--mut); }
  .none { color: var(--mut); }
  .all li { display: flex; align-items: center; justify-content: space-between; min-height: 50px; border-bottom: 1px solid var(--line); font: 500 18px/1.3 var(--told); overflow-wrap: anywhere; }
  form { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 10px; margin-top: 16px; }
  form > :global(.button) { margin-top: 25px; }
  .how { display: grid; gap: 6px; padding-left: 18px; list-style: disc; color: var(--mut); font-size: 15px; line-height: 1.45; }
</style>
