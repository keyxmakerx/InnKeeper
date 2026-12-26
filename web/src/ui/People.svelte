<script lang="ts">
  import type { Snippet } from "svelte";
  import { asks, type Speaker } from "./cast";
  import Button from "./Button.svelte";
  import Fold from "./Fold.svelte";
  import Icon from "./Icon.svelte";
  import ModelTag from "./ModelTag.svelte";
  import PlayedBy from "./PlayedBy.svelte";
  import Portrait from "./Portrait.svelte";
  import { voiceClass } from "./theme";

  /** What the Ledger knows of them now. Leave out what nobody has noted. */
  type Person = {
    who: Speaker;
    doing?: string;
    wears?: string;
    /** They can't be sent out, such as somebody the person plays too. */
    stays?: boolean;
  };
  type Props = {
    people: readonly Person[];
    /** Who the person plays. The last row. */
    you?: Person;
    onyou?: () => void;
    /** Who spoke last. */
    lit?: string;
    /** Who was asked to answer next. */
    called?: string;
    oncall: (id: string) => void;
    /** Takes somebody out of the scene. Leave out for a story that others look after. */
    onout?: (id: string) => void;
    /** Who belongs to the story and is not in the scene. */
    away?: readonly Speaker[];
    onbring?: (id: string) => void;
    /** Changes the AI that writes for somebody. */
    onmodel?: (id: string) => void;
    /** Who speaks when, turn by turn. */
    order?: readonly string[];
    /** Where what it stands in says it already. */
    untitled?: boolean;
    /** Buttons below, such as for the Ledger. */
    children?: Snippet;
  };

  let { people, you, onyou, lit, called, oncall, onout, away = [], onbring, onmodel, order, untitled = false, children }: Props = $props();
  /** So many can be shown at once without pushing the rest away. */
  const FEW = 3;
</script>

{#snippet row({ who, doing, wears }: Person, name: string, button: { label?: string; pressed?: boolean; opens?: "dialog"; onclick?: () => void })}
  <Portrait name={who.name} src={who.src} accent={who.accent} />
  <div class="words">
    {#if button.onclick}
      <button type="button" class="who" aria-label={button.label} title={button.label} aria-pressed={button.pressed} aria-haspopup={button.opens} onclick={button.onclick}>{name}</button>
    {:else}<b class="who">{name}</b>{/if}
    {#if doing}<span class="doing">{doing}</span>{/if}
    {#if wears}<span class="wears">{wears}</span>{/if}
  </div>
{/snippet}

<!-- Who is here, what they do and wear. A tap on somebody has them answer next. -->
{#if !untitled}<h2>Here now</h2>{/if}
<ul class="here-now" aria-label="In the scene">
  {#each people as person (person.who.id)}
    {const { who } = $derived(person)}
    {const turn = $derived((order?.indexOf(who.id) ?? -1) + 1)}
    <li class={[voiceClass(who.accent ?? "gray"), { lit: who.id === lit, called: who.id === called }]}>
      {@render row(person, who.name, { label: asks(who), pressed: who.id === called, onclick: () => oncall(who.id) })}
      {#if turn}<span class="turn">{turn}</span>{/if}
      <!-- Whom another person plays goes when that person does. -->
      {const goes = $derived(onout && !person.stays && who.player === undefined)}
      {#if who.model || who.player || goes}
        <div class="side">
          {#if who.model}<ModelTag model={who.model} who={who.name} onclick={onmodel && (() => onmodel(who.id))} />{/if}
          {#if who.player}<PlayedBy player={who.player} />{/if}
          {#if goes}
            <button type="button" class="out" aria-label="Send out {who.name}" onclick={() => onout?.(who.id)}>
              <Icon name="leave" size={15} />Send out
            </button>
          {/if}
        </div>
      {/if}
    </li>
  {/each}
  {#if you}
    <li class={voiceClass(you.who.accent ?? "gray")}>{@render row(you, `You play ${you.who.name}`, { opens: "dialog", onclick: onyou })}</li>
  {/if}
</ul>
{#if onbring && away.length > 0}
  <div class="away">
    <Fold title="Not in the scene" count={away.length} faces={away} open={away.length <= FEW}>
      <ul aria-label="Not in the scene">
        {#each away as who (who.id)}
          <li class={voiceClass(who.accent ?? "gray")}>
            <Portrait name={who.name} src={who.src} accent={who.accent} size="small" />
            <b class="who words">{who.name}</b>
            <Button small icon="add" aria-label="Bring in {who.name}" onclick={() => onbring(who.id)}>Bring in</Button>
          </li>
        {/each}
      </ul>
    </Fold>
  </div>
{/if}
{#if children}<div class="more">{@render children()}</div>{/if}

<style>
  h2 {
    margin-bottom: 4px;
    font-size: 24px;
  }
  li {
    position: relative;
    display: flex;
    align-items: center;
    gap: 12px;
    margin-top: var(--row-gap, 0px);
    padding: 5px 0;
    border-radius: var(--r);
    background: var(--row, none);
  }
  li:has(button.who:hover) {
    background: var(--soft);
  }
  .words {
    display: grid;
    flex: 1;
    justify-items: start;
    min-width: 0;
    line-height: 1.3;
  }
  .who {
    color: var(--voice);
    font: 700 1.1em/1.15 var(--head);
    text-align: left;
    overflow-wrap: anywhere;
  }
  /* All of the row can be pressed. */
  button.who::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
  }
  button.who:focus-visible {
    outline: none;
  }
  button.who:focus-visible::after {
    border-radius: var(--r);
    outline: 2px solid var(--acc);
    outline-offset: -2px;
  }
  .doing,
  .wears {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .doing {
    font-size: 14.5px;
  }
  .wears {
    color: var(--mut);
    font-size: 13.5px;
    -webkit-line-clamp: 1;
    line-clamp: 1;
  }
  .side {
    position: relative;
    display: grid;
    flex: none;
    /* A long name of a model shortens, and "Send out" stays whole. */
    grid-template-columns: minmax(0, 1fr);
    justify-items: end;
    max-width: max(38%, 7.5em);
  }
  .out {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 38px;
    padding: 0 6px 0 10px;
    border-radius: var(--r);
    color: var(--mut);
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
  }
  .out:hover {
    color: var(--ink);
    text-decoration: underline;
  }
  .away {
    margin-top: 10px;
  }
  .called {
    outline: 2px solid var(--acc);
    outline-offset: -2px;
  }
  .turn {
    min-width: 24px;
    border-radius: var(--r-tag);
    background: var(--soft);
    font: 700 13px/24px var(--ui);
    text-align: center;
  }
  .more {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 12px;
  }
</style>
