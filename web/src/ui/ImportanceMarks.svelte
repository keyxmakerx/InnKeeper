<script lang="ts">
  import { type Importance, importanceNames, importances } from "./importance";

  let { value }: { value: Importance } = $props();
  const reached = $derived(importances.indexOf(value));
</script>

<!-- Five rising notches, for lists. The picker is ImportancePicker. -->
<span class="marks" title={importanceNames[value]}>
  {#each importances as step, index (step)}
    <i class={[`n${index}`, { on: index <= reached }]}></i>
  {/each}
  <span class="unseen">{importanceNames[value]} importance</span>
</span>

<style>
  .marks {
    position: relative;
    display: inline-flex;
    align-items: flex-end;
    gap: 2px;
    height: 15px;
  }
  i {
    width: 4px;
    border-radius: 1px 1px 0 0;
    background: var(--edge);
    opacity: 0.5;
  }
  .on {
    background: var(--gold);
    opacity: 1;
  }
  .n0 {
    height: 5px;
  }
  .n1 {
    height: 7px;
  }
  .n2 {
    height: 9px;
  }
  .n3 {
    height: 12px;
  }
  .n4 {
    height: 15px;
  }
</style>
