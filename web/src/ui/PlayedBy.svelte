<script lang="ts">
  import Icon from "./Icon.svelte";

  /** What they are called in this story. Never what they sign in with. */
  let { player }: { player: string } = $props();
</script>

<!-- Where a character has a model, a person has their name. -->
<span><Icon name="person" size={14} /><span class="unseen">Played by </span>{player}</span>

<style>
  span:not(.unseen) {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    min-height: 26px;
    padding: 0 9px 0 7px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r);
    color: var(--ink);
    font: 600 13px/1.1 var(--ui);
    overflow-wrap: anywhere;
  }
</style>
