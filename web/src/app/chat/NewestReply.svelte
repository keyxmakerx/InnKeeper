<script lang="ts">
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import Icon from "../../ui/Icon.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import type { Playing } from "./playing.svelte";

  type Props = {
    playing: Playing;
    /** The newest reply. */
    line: SavedMessage;
    /** To all that can be done with it, as a press on its text does. */
    onopen: () => void;
  };
  let { playing, line, onopen }: Props = $props();

  const versions = $derived(playing.story.versions(line));
  const at = $derived(versions.findIndex(({ id }) => id === line.id) + 1);
</script>

<!-- Nothing about a text shows that it can be pressed. -->
<div class="newest">
  <button type="button" class="open" aria-haspopup="dialog" onclick={onopen}><Icon name="edit" size={17} />Change this reply</button>
  {#if versions.length > 1}
    <div class="versions" role="group" aria-label="Versions of this reply">
      <IconButton icon="back" label="Earlier version" disabled={at <= 1} onclick={() => void playing.flip(line, at - 1)} />
      <span aria-live="polite">{at} of {versions.length}</span>
      <IconButton icon="next" label="Later version" disabled={at >= versions.length} onclick={() => void playing.flip(line, at + 1)} />
    </div>
  {/if}
</div>

<style>
  .newest,
  .open,
  .versions {
    display: flex;
    align-items: center;
  }
  .newest {
    flex-wrap: wrap;
    gap: 0 14px;
    margin-block: -8px;
    color: var(--mut);
    font-size: 14px;
  }
  .open {
    gap: 7px;
    min-height: 36px;
    color: inherit;
    font: 500 14px var(--ui);
  }
  .open:hover {
    color: var(--ink);
  }
  .versions {
    font-variant-numeric: tabular-nums;
  }
  @media (max-width: 640px) {
    .open {
      min-height: 44px;
    }
  }
</style>
