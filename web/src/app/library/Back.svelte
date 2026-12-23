<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "../../ui/Icon.svelte";

  /** The way back, at the top of a page of the library. */
  let { href, children }: { href: string; children: Snippet } = $props();
</script>

<a {href}><Icon name="back" size={18} />{@render children()}</a>

<style>
  a {
    display: inline-flex;
    align-items: center;
    justify-self: start;
    gap: 6px;
    min-height: 44px;
    color: var(--ink);
    font-weight: 600;
    text-decoration: none;
  }
</style>
