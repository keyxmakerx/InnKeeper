<script lang="ts">
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons";

  type Props = {
    /** What was picked, in words. */
    name: string;
    /** At most four, or it becomes a toolbox. */
    actions: readonly { icon: IconName; label: string; on?: boolean; off?: boolean; onpick: () => void }[];
  };
  let { name, actions }: Props = $props();
</script>

<!-- Beside whatever was tapped on a map that is being changed. -->
<div class="actions" role="group" aria-label={name}>
  {#each actions as { icon, label, on, off, onpick } (label)}
    <button type="button" aria-pressed={on} disabled={off} onclick={onpick}><Icon name={icon} size={20} />{label}</button>
  {/each}
</div>

<style>
  .actions {
    display: flex;
    padding: 4px;
    border-radius: var(--r);
    background: var(--panel);
    box-shadow: 0 4px 22px #0005;
  }
  button {
    display: grid;
    justify-items: center;
    align-content: center;
    gap: 2px;
    min-width: 60px;
    min-height: 50px;
    padding: 0 6px;
    border-radius: var(--r);
    font: 600 13px/1.2 var(--ui);
    white-space: nowrap;
  }
  button:hover {
    background: var(--soft);
  }
  button:active {
    opacity: 0.7;
  }
  button:disabled {
    opacity: 0.45;
  }
  button[aria-pressed="true"] {
    background: var(--fill);
    color: var(--onfill);
  }
</style>
