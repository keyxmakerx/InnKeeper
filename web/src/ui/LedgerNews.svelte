<script lang="ts">
  import Icon from "./Icon.svelte";

  type Props = {
    /** Such as "Wren’s apron is off", the most telling first. */
    news: readonly string[];
    onopen: () => void;
  };

  let { news, onopen }: Props = $props();
</script>

<!-- After a round: what the Ledger took from it. -->
<button type="button" onclick={onopen}>
  <Icon name="book" size={17} />
  <span class="words"><span class="unseen">Ledger: </span>{news[0]}</span>
  {#if news.length > 1}<span class="more">and {news.length - 1} more</span>{/if}
</button>

<style>
  button {
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: 100%;
    min-height: 34px;
    color: var(--mut);
    font-size: 15px;
    text-align: left;
  }
  button:hover {
    color: var(--ink);
  }
  .words {
    overflow: hidden;
    text-decoration: underline;
    text-overflow: ellipsis;
    text-underline-offset: 3px;
    white-space: nowrap;
  }
  .more {
    flex: none;
  }
  @media (max-width: 640px) {
    button {
      min-height: 44px;
    }
  }
</style>
