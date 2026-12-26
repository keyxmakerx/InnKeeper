<script lang="ts">
  import { tick } from "svelte";
  import Button from "./Button.svelte";
  import Fold from "./Fold.svelte";
  import { differing } from "./settle";

  type Item = {
    id: string;
    ask: string;
    /** The texts it is about. With `before`, what that one does not say is marked. */
    texts: readonly { label: string; text: string; before?: string }[];
    /** Such as "Make them one". Without it, there is only a no. */
    yes?: string;
    /** Such as "They are two things". It is not asked again. */
    no: string;
    /** What else a yes does, or why there is none. */
    note?: string;
    /** It would spoil something, so it is covered until they want to see it. */
    isSurprise?: boolean;
  };
  type Props = {
    /** Give it also when it is empty, so that it can say so after the last answer. */
    items: readonly Item[];
    onanswer: (id: string, yes: boolean) => void;
    /** None of them is asked again. */
    onleave: () => void;
    open?: boolean;
  };

  let { items, onanswer, onleave, open = $bindable(false) }: Props = $props();
  const uid = $props.id();
  let answered = $state(false);
  let lead = $state<HTMLElement>();
  /** Surprises that they chose to look at. */
  let seen = $state<string[]>([]);
  const titles: Record<string, HTMLElement | undefined> = {};

  const isCovered = (id: string, isSurprise = false) => isSurprise && !seen.includes(id);

  async function show(id: string) {
    seen = [...seen, id];
    await tick();
    titles[id]?.focus();
  }

  /** The pressed button goes away with its question, so the keyboard needs a place to stand. */
  async function settle(act: () => void) {
    answered = true;
    act();
    await tick();
    lead?.focus();
  }
</script>

<!-- What the Scribe would do but is not sure about. It never asks for an answer by itself. -->
{#if items.length}
  <Fold title="The Scribe wasn’t sure" level={2} count={items.length} bind:open>
    <p class="lead" bind:this={lead} tabindex="-1">Nothing was changed. Leave these as long as you like, the story goes on without an answer.</p>
    {#each items as { id, ask, texts, yes, no, note, isSurprise } (id)}
      <article aria-labelledby="{uid}-{id}">
        <h3 id="{uid}-{id}" bind:this={titles[id]} tabindex="-1">{isCovered(id, isSurprise) ? "A surprise" : ask}</h3>
        {#if isCovered(id, isSurprise)}
          <p class="note">It would tell you something that is to be found out by playing.</p>
          <div class="do"><Button small icon="show" onclick={() => show(id)}>Show it anyway</Button></div>
        {:else}
        <div class="texts">{#each texts as { label, text, before }, place (place)}<p><small>{label}</small>{#each differing(text, before ?? text) as run, at (at)}{#if run.only}<mark>{run.text}</mark>{:else}{run.text}{/if}{/each}</p>{/each}</div>
        {#if note}<p class="note">{note}</p>{/if}
        <div class="do">
          {#if yes}<Button small look="main" onclick={() => settle(() => onanswer(id, true))}>{yes}</Button>{/if}
          <button type="button" class="no" onclick={() => settle(() => onanswer(id, false))}>{no}</button>
        </div>
        {/if}
      </article>
    {/each}
    <button type="button" onclick={() => settle(onleave)}>Leave them all as they are</button>
  </Fold>
{:else if answered}
  <p class="lead" bind:this={lead} tabindex="-1">Nothing is open with the Scribe any more.</p>
{/if}

<style>
  .lead {
    margin-bottom: 12px;
    color: var(--mut);
    font-size: 15px;
  }
  article {
    padding: 14px 0;
    border-top: 1px solid var(--line);
  }
  h3 {
    margin: 0;
    font-family: var(--text);
    font-size: inherit;
    line-height: 1.4;
    font-weight: 700;
  }
  .texts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
    gap: 10px 20px;
    margin: 10px 0 12px;
  }
  .texts p {
    padding-left: 12px;
    border-left: 3px solid var(--line);
    border-image: var(--rule-down) 1;
    line-height: 1.45;
  }
  small {
    display: block;
    color: var(--mut);
    font-size: 14px;
  }
  .note {
    margin: 0 0 12px;
    font-size: 15px;
  }
  mark {
    background: var(--mark);
    color: var(--onmark);
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  button {
    min-height: 44px;
    margin-top: 6px;
    color: var(--acc);
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .no {
    margin: 0;
    padding: 0 10px;
    color: var(--ink);
    text-decoration: none;
  }
  .no:hover {
    text-decoration: underline;
  }
</style>
