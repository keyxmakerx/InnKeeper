<script lang="ts">
  import Choice, { type Option } from "../../ui/Choice.svelte";
  import Button from "../../ui/Button.svelte";

  type Props = {
    title: string;
    about: string;
    /** How things stand, such as who made this choice. */
    note?: string | undefined;
    /** The note needs attention. */
    warn?: boolean;
    /** Empty: there is nothing to pick, and the note says so. */
    options: readonly Option[];
    value: string;
    disabled?: boolean;
    onpick: (value: string) => void;
    /** Shown in place of the choice while there is nothing to pick from. */
    onadd?: (() => void) | undefined;
  };

  let { title, about, note, warn = false, options, value, disabled, onpick, onadd }: Props = $props();
  const id = $props.id();
</script>

<!-- One job of the AI and the model that does it. -->
<li>
  <div class="words">
    <h3 id="{id}-title">{title}</h3>
    <p id="{id}-about">{about}</p>
  </div>
  <div class="pick">
    {#if onadd}
      <Button small icon="add" aria-label="Add your own: {title}" onclick={onadd}>Add your own</Button>
    {:else if options.length > 0}
      <Choice
        {options}
        {disabled}
        aria-labelledby="{id}-title"
        aria-describedby="{id}-about{note ? ` ${id}-note` : ''}"
        bind:value={() => value, (wanted) => wanted !== undefined && onpick(wanted)}
      />
    {/if}
    {#if note}<p id="{id}-note" class={{ warn }}>{note}</p>{/if}
  </div>
</li>

<style>
  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 280px);
    align-items: center;
    gap: 8px 20px;
    padding: 12px 0;
  }
  li:first-child {
    padding-top: 0;
  }
  li:last-child {
    padding-bottom: 0;
  }
  li + :global(li) {
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  h3 {
    font: 600 16px/1.4 var(--ui);
  }
  p {
    color: var(--mut);
    font-size: 14px;
    line-height: 1.4;
  }
  .pick :global(* + p) {
    margin-top: 5px;
  }
  .warn {
    color: var(--bad);
    font-weight: 600;
  }
  @media (max-width: 640px) {
    li {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
