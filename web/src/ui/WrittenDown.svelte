<script lang="ts">
  import Button from "./Button.svelte";
  import Differing from "./Differing.svelte";
  import Icon from "./Icon.svelte";
  import type { Written } from "./written";

  type Props = {
    items: readonly (Written & { at?: number })[];
    /** `undone` is false when it is brought back. */
    onundo: (id: string, undone: boolean) => void;
  };

  let { items, onundo }: Props = $props();
  const clock = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
</script>

<!-- What was written down by itself. It is done already, so nothing here has to be answered. -->
<ul>
  {#each items as { id, icon, title, text, before, line, undone, settled, at } (id)}
    <li class={{ undone }}>
      <span class="icon"><Icon name={icon} size={19} /></span>
      <div class="words">
        <b>{title}</b>
        {#if at !== undefined}<time datetime={new Date(at).toISOString()}>{clock.format(at)}</time>{/if}
        <p>{#if before === undefined}{text}{:else}<Differing {before} now={text} />{/if}</p>
        {#if undone}<small>Taken back. It is as it was before.</small>{:else if settled || line}<small>{settled ?? line}</small>{/if}
      </div>
      {#if !settled}
        <Button small icon={undone ? "retry" : "undo"} aria-label="{undone ? 'Bring back' : 'Undo'}: {title}" onclick={() => onundo(id, !undone)}>{undone ? "Bring back" : "Undo"}</Button>
      {/if}
    </li>
  {/each}
</ul>

<style>
  li {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: start;
    gap: 4px 12px;
    padding: 14px 0;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  li:last-child {
    border-bottom: 0;
  }
  .icon {
    margin-top: 2px;
    color: var(--mut);
  }
  .words {
    overflow-wrap: anywhere;
  }
  time {
    margin-left: 6px;
    color: var(--mut);
    font-size: 14px;
    white-space: nowrap;
  }
  p {
    margin-top: 2px;
    line-height: 1.45;
  }
  small {
    display: block;
    margin-top: 4px;
    color: var(--mut);
    font-size: 14px;
  }
  .undone p {
    color: var(--mut);
    text-decoration: line-through;
  }
</style>
