<script lang="ts">
  import type { Shows } from "../../protocol/Shows";
  import Icon from "../../ui/Icon.svelte";
  import OptionCards from "../../ui/OptionCards.svelte";
  import { showsChoices } from "./traits";

  type Props = {
    /** The section's name, for those who cannot see where this stands. */
    of: string;
    shows: Shows | null;
    onchange: (shows: Shows | null) => void;
  };
  let { of, shows, onchange }: Props = $props();

  const id = $props.id();
  let open = $state(false);
  const now = $derived(showsChoices.find(({ value }) => value === (shows ?? "written"))!);
</script>

<!-- How strongly a trait shows. One quiet line until it is pressed. -->
<div class="shows">
  <button
    type="button"
    aria-expanded={open}
    aria-controls="{id}-in"
    aria-label="{of} shows: {now.label.toLowerCase()}"
    onclick={() => (open = !open)}
  >
    Shows: <b>{now.label.toLowerCase()}</b><Icon name="down" size={13} />
  </button>
  <div id="{id}-in">
    {#if open}
      <OptionCards
        label="How strongly {of} shows"
        options={showsChoices}
        bind:value={() => now.value, (value) => onchange(value === "written" ? null : value)}
      />
    {/if}
  </div>
</div>

<style>
  .shows {
    padding-left: 15px;
  }
  button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 34px;
    color: var(--mut);
    font-size: 14px;
  }
  button:hover,
  button[aria-expanded="true"] {
    color: var(--ink);
  }
  button > :global(svg) {
    transition: rotate 0.15s;
  }
  button[aria-expanded="true"] > :global(svg) {
    rotate: 180deg;
  }
  div:not(:empty) > :global(fieldset) {
    margin: 4px 0 8px;
  }
  @media (max-width: 640px) {
    .shows {
      padding-left: 0;
    }
    button {
      min-height: 44px;
      margin-left: 15px;
    }
  }
</style>
