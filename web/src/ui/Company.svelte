<script lang="ts">
  import { asks, type Speaker } from "./cast";
  import Icon from "./Icon.svelte";
  import Portrait from "./Portrait.svelte";
  import { voiceClass } from "./theme";

  type Props = {
    /** Everybody here. */
    people: readonly Speaker[];
    /** Who spoke last. They have the large picture where there is one. */
    lit?: string;
    /** Who was asked to answer next. */
    called?: string;
    oncall: (id: string) => void;
    /** Shows everybody, where more are here than fit. */
    onmore: () => void;
  };

  let { people, lit, called, oncall, onmore }: Props = $props();

  /** The most that fit beside the large one on a small phone. */
  const MOST = 5;
  const now = $derived(people.find(({ id }) => id === lit));
  const shown = $derived.by(() => {
    if (people.length <= MOST) return people;
    const first = people.slice(0, MOST - 1);
    return !now || first.includes(now) ? first : [...first.slice(0, -1), now];
  });

  /** Whose name a finger has asked for. */
  let named = $state<string>();
  /** Whom a mouse or the keyboard is on. */
  let over = $state<string>();
  const told = $derived(people.find(({ id }) => id === (named ?? over)));
  let row = $state<HTMLElement>();

  /** What pressed a face last. Not every browser says so with the click itself. */
  let pointer: string | undefined;
  function pressed({ id, player }: Speaker) {
    const isFinger = pointer === "touch";
    pointer = undefined;
    // Somebody plays them, so nobody else can have them answer. Their name still shows.
    if (player !== undefined) {
      named = id;
      return;
    }
    // A finger can't rest on a face to learn who it is, so its first press says that.
    if (isFinger && named !== id) {
      named = id;
      return;
    }
    named = undefined;
    oncall(id);
  }
</script>

<svelte:window
  onpointerdown={({ target }) => {
    if (named && !(target instanceof Node && row?.contains(target))) named = undefined;
  }}
/>

{#snippet face(who: Speaker, large: boolean)}
  <button
    type="button"
    class={[voiceClass(who.accent ?? "gray"), { large, now: !large && who === now && who.src, called: who.id === called, named: who === told }]}
    aria-label={asks(who)}
    aria-pressed={who.id === called}
    aria-disabled={who.player !== undefined}
    onpointerdown={({ pointerType }) => (pointer = pointerType)}
    onclick={() => pressed(who)}
    onpointerenter={({ pointerType }) => pointerType !== "touch" && (over = who.id)}
    onpointerleave={() => (over = undefined)}
    onfocus={({ currentTarget }) => currentTarget.matches(":focus-visible") && (over = who.id)}
    onblur={() => (over = named = undefined)}
  >
    <Portrait name={who.name} src={who.src} accent={who.accent} size="full" />
  </button>
{/snippet}

<!-- Everybody's face in the scene. A mouse or the keyboard shows the name and a press has them
     answer next. A finger shows the name first, and its second press has them answer. -->
<div class="company" role="group" aria-label="Who is here" bind:this={row}>
  <div class="row">
    {#each shown as who (who.id)}{@render face(who, false)}{/each}
    {#if shown.length < people.length}
      <button type="button" class="more" aria-haspopup="dialog" aria-label="Everybody here, {people.length - shown.length} more" onclick={onmore}>
        <Icon name="add" size={14} />{people.length - shown.length}
      </button>
    {/if}
  </div>
  {#if now?.src}{#key now.id}{@render face(now, true)}{/key}{/if}
  <p class={["tag", { unseen: !told }]} role="status">
    {#if told}
      <b>{told.name}</b>
      <span>{told.player !== undefined ? `played by ${told.player}` : told.id === called ? "goes next" : named ? "Press again and they go next" : "Click and they go next"}</span>
    {/if}
  </p>
</div>

<style>
  .company {
    position: absolute;
    inset: auto 14px var(--face-bottom, 30px);
    display: flex;
    align-items: flex-end;
    pointer-events: none;
  }
  button {
    position: relative;
    flex: none;
    width: 44px;
    border-radius: var(--r-pic);
    pointer-events: auto;
  }
  button :global(.face) {
    height: 48px;
    aspect-ratio: auto;
    border-radius: min(var(--r-face), 12px);
    font-size: 21px;
  }
  .row {
    display: flex;
    gap: 5px;
  }
  .now {
    display: none;
  }
  .large {
    width: 88px;
    margin-left: auto;
    animation: fade var(--calm) ease-out;
  }
  .large :global(.face) {
    height: 108px;
    border-radius: var(--r-pic);
    font-size: 40px;
  }
  .called,
  .named {
    outline: 3px solid var(--acc);
    outline-offset: 2px;
  }
  .more {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 48px;
    border-radius: min(var(--r-face), 12px);
    background: var(--panel);
    color: var(--ink);
    font-weight: 700;
  }
  /* Above the row, so that no finger covers it. */
  .tag {
    position: absolute;
    bottom: 56px;
    left: 0;
    max-width: calc(100% - 100px);
    padding: 5px 11px 6px;
    border-radius: var(--r);
    background: var(--panel);
    color: var(--ink);
    font-size: 13.5px;
    line-height: 1.3;
  }
  .tag b {
    display: block;
    font: 700 16px/1.2 var(--head);
    overflow-wrap: anywhere;
  }
  .tag span {
    color: var(--mut);
  }

  /* No large picture where the lines are cards over the scene: a row below the name. */
  @media (max-width: 640px) {
    :global(:root[data-lines="cards"]) .company {
      inset: 68px 12px auto;
      & .large {
        display: none;
      }
      & .now {
        display: block;
      }
      & .tag {
        top: 54px;
        bottom: auto;
        z-index: 3;
      }
    }
  }
  @media (max-width: 640px) and (max-height: 520px) {
    .company {
      display: none;
    }
  }
  @media (min-width: 641px) {
    .company {
      bottom: 24px;
      left: 24px;
    }
    .large {
      display: none;
    }
    .now {
      display: block;
    }
  }
</style>
