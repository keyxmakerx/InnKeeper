<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import type { Fresh } from "./ledger";

  type Props = {
    name: string;
    open: boolean;
    ontoggle: () => void;
    fresh?: Fresh;
    was?: string;
    locked?: boolean;
    /** Who alone knows it, in words. */
    secret?: string;
    /** A piece of clothing, under its line. */
    piece?: boolean;
    value: Snippet;
    /** To change it, unfolded in place. */
    children: Snippet;
  };

  let { name, open, ontoggle, fresh, was, locked = false, secret, piece = false, value, children }: Props = $props();
  const id = $props.id();
</script>

<!-- One ruled line of a page. Pressing it anywhere unfolds what can be done with it. -->
<li class={{ open, piece, fresh }}>
  <button type="button" aria-expanded={open} aria-controls="{id}-in" onclick={ontoggle}>
    <span class="name">{#if !piece}{name}{/if}</span>
    <span class="value">
      {#if piece}<b>{name}</b> {/if}{@render value()}
      {#if secret}<span class={["was", { whole: piece }]}>{secret}</span>{/if}
      {#if was}<span class="was">before: {was}</span>{/if}
    </span>
    {#if fresh}<span class="tag">{fresh === "new" ? "New" : "Changed"}</span>{/if}
    <span class="sign">
      <Icon name={locked ? "lock" : "edit"} size={16} />{#if locked}<span class="unseen">Locked.</span>{/if}
    </span>
  </button>
  <div id="{id}-in" class="in" hidden={!open}>{#if open}{@render children()}{/if}</div>
</li>

<style>
  li {
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  button {
    display: flex;
    align-items: baseline;
    gap: 10px;
    width: 100%;
    min-height: 44px;
    padding: 9px 8px 9px 0;
    text-align: left;
  }
  @media (hover: hover) {
    button:hover {
      background: var(--soft);
    }
  }
  .open > button {
    background: var(--soft);
  }
  /* The margin of an account book, in the character's colour. */
  .name {
    flex: none;
    align-self: stretch;
    width: var(--margin, 104px);
    margin-block: -9px;
    padding: 11px 8px 9px;
    border-right: 3px double var(--voice);
    color: var(--mut);
    font-size: 14px;
    font-weight: 600;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  .value {
    flex: 1;
    min-width: 0;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }
  .was {
    display: block;
    color: var(--mut);
    font-size: 14px;
  }
  .whole {
    flex-basis: 100%;
  }
  .tag {
    flex: none;
    padding: 1px 7px;
    border-radius: var(--r-pill);
    background: var(--mark);
    color: var(--onmark);
    font-size: 13px;
    font-weight: 600;
  }
  .sign {
    position: relative;
    flex: none;
    align-self: center;
    height: 16px;
    color: var(--mut);
    line-height: 0;
  }
  .piece .value {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 3px 10px;
  }
  b {
    font-weight: 600;
  }
  .in {
    display: grid;
    gap: 12px;
    padding: 12px 10px 16px;
    background: var(--panel);
  }
  .in[hidden] {
    display: none;
  }
  @media (max-width: 640px) {
    .name {
      width: var(--margin, 92px);
    }
  }
</style>
