<script lang="ts">
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons";

  type Tool = {
    icon: IconName;
    label: string;
    /** For one that stays on until another is chosen. */
    on?: boolean;
    /** What it opens is open. */
    open?: boolean;
    go: () => void;
  };
  type Props = {
    /** What all of them are for. */
    label: string;
    tools: readonly Tool[];
  };
  let { label, tools }: Props = $props();
</script>

<!-- Under a map: what can be done with it, each as a drawing with its word. -->
<div role="group" aria-label={label}>
  {#each tools as { icon, label, on, open, go } (label)}
    <button type="button" aria-pressed={on} aria-expanded={open} onclick={go}><Icon name={icon} size={23} />{label}</button>
  {/each}
</div>

<style>
  div {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-around;
    gap: 2px;
    width: min(100%, 460px);
    margin: 0 auto;
  }
  button {
    display: grid;
    flex: 1 0 auto;
    justify-items: center;
    align-content: center;
    gap: 3px;
    min-width: 56px;
    max-width: 116px;
    min-height: 54px;
    padding: 6px 4px;
    border-radius: var(--r);
    font-size: 13px;
    line-height: 1.2;
    transition: background-color var(--quick) var(--ease);
  }
  button:hover {
    background: var(--soft);
  }
  button:active {
    opacity: 0.7;
  }
  button[aria-pressed="true"] {
    background: var(--fill);
    color: var(--onfill);
  }
</style>
