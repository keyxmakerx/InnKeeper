<script lang="ts">
  import { changes } from "./settle";

  type Props = { before: string; now: string };
  let { before, now }: Props = $props();
</script>

<!-- What a text says now: the new words marked, after the ones they replace. -->
{#each changes(before, now) as change, index (index)}{#if "same" in change}{change.same}{:else}{#if change.gone}<del>{change.gone}</del>{/if}{#if change.gone && change.added}{" "}{/if}{#if change.added}<ins>{change.added}</ins>{/if}{/if}{/each}

<style>
  del {
    color: var(--mut);
  }
  ins {
    background: var(--mark);
    color: var(--onmark);
    text-decoration: none;
  }
</style>
