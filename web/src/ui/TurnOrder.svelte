<script lang="ts" module>
  export type Turns = "natural" | "list" | "random" | "choose";
  export const turnNames: Record<Turns, string> = {
    natural: "Natural",
    list: "Turn by turn",
    random: "Random order",
    choose: "I choose",
  };
  /** For the button beside the message box. */
  export const orderNames: Record<Turns, string> = {
    natural: "Order: Natural",
    list: "Order: By turns",
    random: "Order: Random",
    choose: "Order: I choose",
  };
</script>

<script lang="ts">
  import type { Speaker } from "./cast";
  import IconButton from "./IconButton.svelte";
  import OptionCards from "./OptionCards.svelte";
  import Portrait from "./Portrait.svelte";

  type Props = {
    turns: Turns;
    onturns: (turns: Turns) => void;
    /** Everyone who can speak, in the order of their turns. */
    order: readonly Speaker[];
    onorder: (ids: string[]) => void;
  };

  let { turns, onturns, order, onorder }: Props = $props();
  let list = $state<HTMLElement>();
  let said = $state("");

  const about: Record<Turns, string> = {
    natural: "Whoever has something to say answers.",
    list: "Everyone speaks once, in your order. Then it is your turn.",
    random: "Everyone gets a turn, in no fixed order.",
    choose: "Nobody speaks until you tap someone.",
  };
  const options = (Object.keys(turnNames) as Turns[]).map((value) => ({
    value,
    label: turnNames[value],
    about: about[value],
  }));

  function move(index: number, by: -1 | 1) {
    const ids = order.map(({ id }) => id);
    const [id] = ids.splice(index, 1);
    ids.splice(index + by, 0, id!);
    said = `${order[index]!.name} is now number ${index + by + 1}.`;
    onorder(ids);
    // The same button of the same person, or the other one at either end.
    const end = index + by === 0 || index + by === ids.length - 1;
    requestAnimationFrame(() => {
      const row = list?.children[index + by];
      row?.querySelectorAll("button")[(by < 0) !== end ? 0 : 1]?.focus();
    });
  }
</script>

<!-- Who speaks after whom. The order itself only matters turn by turn. -->
<h3>Who speaks next</h3>
<OptionCards label="Who speaks next" {options} value={turns} onchange={onturns} />
{#if turns === "list"}
  <ol bind:this={list} aria-label="The order of turns">
    {#each order as who, index (who.id)}
      <li>
        <span class="at">{index + 1}</span>
        <Portrait name={who.name} src={who.src} accent={who.accent} size="tiny" />
        <span class="name">{who.name}</span>
        <IconButton icon="up" label="{who.name} earlier" disabled={index === 0} onclick={() => move(index, -1)} />
        <IconButton
          icon="down"
          label="{who.name} later"
          disabled={index === order.length - 1}
          onclick={() => move(index, 1)}
        />
      </li>
    {/each}
  </ol>
  <p>Then it is your turn.</p>
{/if}
<p class="unseen" role="status">{said}</p>

<style>
  h3 {
    margin-bottom: 8px;
    font: 700 16px/1.3 var(--ui);
  }
  ol {
    margin-top: 12px;
  }
  li {
    display: flex;
    align-items: center;
    gap: 9px;
    min-height: 46px;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .at {
    min-width: 20px;
    color: var(--mut);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .name {
    flex: 1;
    min-width: 0;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  p {
    margin: 10px 0 18px;
    color: var(--mut);
    font-size: 15px;
  }
</style>
