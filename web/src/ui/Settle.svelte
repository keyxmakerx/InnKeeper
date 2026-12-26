<script lang="ts" generics="Id extends string">
  import Button from "./Button.svelte";
  import { differing, type Side } from "./settle";

  type Matter = {
    id: Id;
    name: string;
    here: string;
    there: string;
    /** Both can stay, one after the other. Only for text. */
    both?: boolean;
  };
  type Pick = Side | "both";
  type Props = {
    matters: readonly Matter[];
    /** What each side is called, such as "On this computer", and when it was changed. */
    sides: Record<Side, { title: string; when: string }>;
    picks: Partial<Record<Id, Pick>>;
    onpick: (picks: Partial<Record<Id, Pick>>) => void;
  };

  let { matters, sides, picks, onpick }: Props = $props();
  const id = $props.id();
  const both = ["here", "there"] as const;

  const taken = (matter: Id, side: Side) => picks[matter] === side || picks[matter] === "both";

  function all(side: Side) {
    onpick(Object.fromEntries(matters.map((matter) => [matter.id, side])) as Record<Id, Pick>);
  }
  const pick = (matter: Id, value: Pick) => onpick({ ...picks, [matter]: value } as Partial<Record<Id, Pick>>);
</script>

<!-- One thing was changed in two places. What only one side has is marked. -->
<div class="all">
  {#each both as side (side)}<Button small onclick={() => all(side)}>Take all: {sides[side].title}</Button>{/each}
</div>
<div class="heads" aria-hidden="true">
  {#each both as side (side)}<p><b>{sides[side].title}</b><small>{sides[side].when}</small></p>{/each}
</div>
{#each matters as matter (matter.id)}
  <fieldset>
    <legend>{matter.name}</legend>
    <div class="two">
      {#each both as side (side)}
        <label class={{ on: taken(matter.id, side), off: picks[matter.id] && !taken(matter.id, side) }}>
          <input type="radio" name="{id}-{matter.id}" checked={picks[matter.id] === side} onchange={() => pick(matter.id, side)} />
          <span>
            <small class="where">{sides[side].title}, {sides[side].when}</small>
            {#each differing(matter[side], matter[side === "here" ? "there" : "here"]) as run, at (at)}{#if run.only}<mark>{run.text}</mark>{:else}{run.text}{/if}{:else}<em>Empty</em>{/each}
          </span>
        </label>
      {/each}
    </div>
    {#if matter.both}
      <label class="both"><input type="radio" name="{id}-{matter.id}" checked={picks[matter.id] === "both"} onchange={() => pick(matter.id, "both")} />Keep both, one after the other</label>
    {/if}
  </fieldset>
{/each}

<style>
  .all {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-bottom: 8px;
  }
  .heads,
  .two {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
  }
  .heads {
    padding-top: 12px;
  }
  small {
    display: block;
    color: var(--mut);
    font-size: 14px;
  }
  /* Written in each box on a phone, and for screen readers everywhere. */
  .where {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  fieldset {
    padding: 18px 0;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  legend {
    float: left;
    width: 100%;
    margin-bottom: 10px;
    font: 700 21px/1.2 var(--head);
  }
  .two {
    clear: both;
  }
  label {
    position: relative;
    display: flex;
    gap: 12px;
    min-width: 0;
    padding: 13px 15px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r);
    line-height: 1.5;
    cursor: pointer;
  }
  label span {
    min-width: 0;
    overflow-wrap: anywhere;
    white-space: pre-line;
  }
  label:hover {
    background: var(--soft);
  }
  label:has(:focus-visible) {
    outline: 2px solid var(--acc);
    outline-offset: 2px;
  }
  .on {
    border-color: var(--acc);
    background: var(--panel);
    box-shadow: inset 0 0 0 1px var(--acc);
  }
  .off {
    color: var(--mut);
  }
  .off mark {
    background: none;
    color: inherit;
    text-decoration: line-through;
  }
  mark {
    background: var(--mark);
    color: var(--onmark);
  }
  input {
    appearance: none;
    flex: none;
    width: 18px;
    height: 18px;
    margin: 3px 0 0;
    border: 1.5px solid var(--edge);
    border-radius: var(--r-round);
    outline: 0;
    background: var(--field);
    cursor: pointer;
  }
  input:checked {
    border: 5.5px solid var(--acc);
    background: var(--onacc);
  }
  .both {
    display: inline-flex;
    min-height: 44px;
    margin-top: 6px;
    padding: 8px 4px;
    border: 0;
  }
  @media (max-width: 640px) {
    .two {
      grid-template-columns: minmax(0, 1fr);
      gap: 8px;
    }
    .heads {
      display: none;
    }
    .where {
      position: static;
      width: auto;
      height: auto;
      margin-bottom: 2px;
      overflow: visible;
      clip-path: none;
    }
  }
  @media (forced-colors: active) {
    input {
      appearance: auto;
    }
  }
</style>
