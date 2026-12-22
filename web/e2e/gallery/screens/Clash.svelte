<script lang="ts">
  import Button from "../../../src/ui/Button.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import Portrait from "../../../src/ui/Portrait.svelte";
  import { faces } from "./data";

  type Side = "left" | "right" | "both";
  type Bit = [text: string, only?: true];
  type Part = { name: string; left: Bit[]; right: Bit[]; pick?: Side; both?: boolean };
  const start = (): Part[] => [
    { name: "In one line", left: [["Runs the Lantern Inn. Copper hair, dry humour, "], ["hard to lie to.", true]], right: [["Runs the Lantern Inn. Copper hair, dry humour, "], ["and a very long memory.", true]], both: true },
    { name: "How she talks", left: [["Dry and gentle. "], ["Asks questions she knows the answers to.", true]], right: [["Dry and gentle. "], ["Never raises her voice, and never has to.", true]], both: true },
    { name: "How important she is", left: [["Critical", true]], right: [["Important", true]] },
  ];
  let parts = $state(start());
  let done = $state(false);
  const left = $derived(parts.filter((part) => !part.pick).length);
  const sides = [{ id: "left", title: "On this computer", when: "Today, 21:20" }, { id: "right", title: "On your phone", when: "Today, 21:14, without a connection" }] as const;
</script>

<div class="page">
  {#if done}
    <div class="end"><span><Portrait {...faces.wren} size="large" /></span><h1>Wren is whole again</h1><p>Both devices will have the same from now on.</p><div class="row"><Button look="main" href="#list">Back to the story</Button><Button onclick={() => { parts = start(); done = false; }}>Look at it again</Button></div></div>
  {:else}
    <header><Portrait {...faces.wren} size="large" /><div><h1>Wren was changed in two places</h1><p class="mut">6 other changes fitted together by themselves. These {parts.length} did not: choose what stays.</p></div></header>
    <div class="all">
      {#each sides as side (side.id)}
        <Button small onclick={() => { for (const part of parts) part.pick = side.id; }}>Take all from {side.id === "left" ? "this computer" : "your phone"}</Button>
      {/each}
    </div>
    <div class="heads" aria-hidden="true">{#each sides as side (side.id)}<p><b>{side.title}</b><small>{side.when}</small></p>{/each}</div>
    {#each parts as part (part.name)}
      <fieldset>
        <legend>{part.name}</legend>
        <div class="two">
          {#each sides as side (side.id)}
            <label class={{ on: part.pick === side.id || part.pick === "both", off: part.pick && part.pick !== side.id && part.pick !== "both" }}>
              <input type="radio" name={part.name} value={side.id} bind:group={part.pick} />
              <span><small class="where">{side.title}</small>{#each part[side.id] as [text, only], at (at)}{#if only}<mark>{text}</mark>{:else}{text}{/if}{/each}</span>
            </label>
          {/each}
        </div>
        {#if part.both}<label class="both"><input type="radio" name={part.name} value="both" bind:group={part.pick} />Keep both, one after the other</label>{/if}
      </fieldset>
    {/each}
    <div class="foot"><Button look="main" disabled={left > 0} onclick={() => (done = true)}>Keep these</Button><p class="mut" role="status">{left ? `${left} still to choose` : "All chosen"}</p><p class="mut wait"><Icon name="info" size={16} />You can go on playing. Nothing is lost until you choose.</p></div>
  {/if}
</div>

<style>
  .page { max-width: 860px; }
  header { display: flex; align-items: center; gap: 20px; }
  h1 { font-size: 36px; }
  .mut { color: var(--mut); }
  .all, .row { display: flex; flex-wrap: wrap; gap: 10px; }
  .all { margin: 20px 0 8px; }
  .heads, .two { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  .heads { padding: 12px 0 0; }
  small { display: block; color: var(--mut); font-size: 14px; }
  .where { display: none; }
  fieldset { padding: 18px 0; border-bottom: 1px solid var(--line); }
  legend { float: left; width: 100%; margin-bottom: 10px; font: 700 21px/1.2 var(--head); }
  .two { clear: both; }
  label { display: flex; gap: 12px; padding: 13px 15px; border: 1.5px solid var(--edge); border-radius: var(--r); line-height: 1.5; cursor: pointer; }
  label:hover { background: var(--soft); }
  label:has(:focus-visible) { outline: 2px solid var(--acc); outline-offset: 2px; }
  .on { border-color: var(--acc); background: var(--panel); box-shadow: inset 0 0 0 1px var(--acc); }
  .off { color: var(--mut); }
  .off mark { background: none; color: inherit; text-decoration: line-through; }
  mark { background: var(--mark); color: var(--onmark); }
  input { appearance: none; flex: none; width: 18px; height: 18px; margin: 3px 0 0; border: 1.5px solid var(--edge); border-radius: 50%; outline: 0; background: var(--field); }
  input:checked { border: 5.5px solid var(--acc); background: var(--onacc); }
  .both { display: inline-flex; min-height: 44px; margin-top: 6px; padding: 8px 4px; border: 0; }
  .foot { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; padding-top: 20px; }
  .wait { display: flex; gap: 8px; flex-basis: 100%; font-size: 15px; }
  .wait :global(svg) { flex: none; margin-top: 4px; }
  .end { display: grid; justify-items: start; gap: 14px; max-width: 520px; }
  @media (max-width: 640px) { .two { grid-template-columns: minmax(0, 1fr); gap: 8px; } .heads { display: none; } .where { display: block; margin-bottom: 2px; } h1 { font-size: 28px; } header { align-items: flex-start; gap: 14px; } }
</style>
