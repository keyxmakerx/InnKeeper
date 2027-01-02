<script lang="ts">
  import { readerNames } from "../../ui/readers";
  import Switch from "../../ui/Switch.svelte";
  import type { Behind } from "./ties";

  type Props = {
    /** Ties to somebody who does not come along. */
    ties: readonly Behind[];
    /** Ids of those that go along all the same. */
    ticked: readonly string[];
  };
  let { ties, ticked = $bindable() }: Props = $props();

  const hintOf = ({ line, reader, hidden }: Behind) =>
    hidden ? "Their page says what it is." : [line, reader !== "everyone" && `${readerNames[reader]}.`].filter(Boolean).join(" ") || undefined;
</script>

<!-- What tells of somebody who was not chosen to go along stays, unless the person says so. -->
<details>
  <summary>{ties.length === 1 ? "1 connection leads" : `${ties.length} connections lead`} to somebody who doesn’t come along</summary>
  <p>They stay with you unless you tick them. Then the name and the line go along, and nothing else of that person.</p>
  {#each ties as tie (tie.id)}
    <Switch
      look="box"
      label={tie.label}
      hint={hintOf(tie)}
      bind:checked={() => ticked.includes(tie.id), (on) => (ticked = on ? [...ticked, tie.id] : ticked.filter((id) => id !== tie.id))}
    />
  {/each}
</details>

<style>
  summary {
    min-height: 44px;
    align-content: center;
    font-weight: 600;
    cursor: pointer;
  }
  p {
    color: var(--mut);
    font-size: 15px;
  }
</style>
