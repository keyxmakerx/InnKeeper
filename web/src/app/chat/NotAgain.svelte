<script lang="ts">
  import Icon from "../../ui/Icon.svelte";
  import { unfold } from "../../ui/motion";
  import { openings } from "../../engine";
  import { plainly, type Tired, WHY_NOT } from "../tired/tired.svelte";

  type Props = {
    tired: Tired;
    /** The reply, as it stands in the story. */
    text: string;
    /** Whether one character speaks in it, and not the narrator. */
    isOnePerson: boolean;
    picking: boolean;
    /** To the page with the list. */
    onlist: () => void;
  };
  let { tired, text, isOnePerson, picking = $bindable(), onlist }: Props = $props();

  const offered = $derived(picking ? openings(text, isOnePerson) : []);
  const last = $derived(offered.findLast((one) => tired.has(one)));
  let problem = $state<string>();
  const wrong = $derived(problem ?? (tired.unsaved && "The last change could not be saved. It is gone when you leave."));
  /** A question stays one. A comma or a full stop says nothing here. */
  const asSaid = (words: string) => words.replace(/[\s,.…]+$/u, "");

  function press(words: string) {
    problem = undefined;
    if (tired.has(words)) return tired.remove(words);
    const why = tired.add(words);
    problem = why && WHY_NOT[why];
  }
  let row: HTMLElement;
  /** On a small phone what unfolds would lie below the edge. */
  const inSight = () => row.scrollIntoView({ block: "nearest" });
</script>

<div class={["again", { picking }]} bind:this={row}>
  <button type="button" class="do" aria-expanded={picking} onclick={() => (picking = !picking)}>
    <Icon name="rubber" size={21} /><span>Not again</span><span class="arrow"><Icon name="down" size={18} /></span>
  </button>
  {#if picking}
    <div class="pick" transition:unfold onintroend={inSight}>
      {#if offered.length}
        <p>Pick what you don’t want to hear again. InnKeeper cuts it when somebody opens with it.</p>
        <div class="chips">
          {#each offered as one (one)}
            <button type="button" class="opening" aria-pressed={tired.has(one)} disabled={!tired.ready} onclick={() => press(one)}>
              {#if tired.has(one)}<Icon name="done" size={17} />{/if}“{asSaid(one)}”
            </button>
          {/each}
        </div>
      {:else}
        <p>There is nothing to cut here. InnKeeper only cuts words that somebody opens with and then goes on speaking.</p>
      {/if}
      <p class="said" role="status">
        {#if wrong}
          <span>{wrong}</span>
          <button type="button" class="link" onclick={onlist}>Your list</button>
        {:else if last}
          <span>From now on InnKeeper cuts “{plainly(last)}” when somebody opens with it, in all your stories.</span>
          <button type="button" class="link" onclick={() => tired.remove(last)}>Undo</button>
          <button type="button" class="link" onclick={onlist}>Your list</button>
        {/if}
      </p>
    </div>
  {/if}
</div>

<style>
  .do {
    display: flex;
    gap: 12px;
    align-items: center;
    width: 100%;
    min-height: 48px;
    border-radius: var(--r);
    text-align: left;
  }
  .do:hover {
    background: var(--soft);
  }
  .do > :global(svg) {
    color: var(--acc);
  }
  .arrow {
    margin-left: auto;
    color: var(--mut);
    transition: rotate 0.2s;
  }
  .picking .arrow {
    rotate: 180deg;
  }
  .pick {
    display: grid;
    gap: 10px;
    padding: 0 0 8px 33px;
  }
  .pick p {
    color: var(--mut);
    font-size: 14.5px;
    line-height: 1.38;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 9px;
  }
  .opening {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 46px;
    padding: 0 16px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r);
    background: var(--panel);
    font: 500 17px/1.2 var(--told);
    text-align: left;
  }
  .opening[aria-pressed="true"] {
    border-color: var(--acc);
    background: var(--acc);
    color: var(--onacc);
  }
  .said {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 14px;
  }
  .pick .said span {
    flex: 1 1 100%;
    color: var(--ink);
  }
  .said:not(:has(span)) {
    height: 0;
    margin-top: -10px;
  }
  .link {
    position: relative;
    color: var(--acc);
    font: 600 14.5px var(--ui);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .link::after {
    content: "";
    position: absolute;
    inset: -12px -6px;
  }
</style>
