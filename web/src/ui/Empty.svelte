<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons";

  type Props = {
    /** What is missing, such as "No characters yet." */
    title: string;
    /** How something gets here, in one sentence. */
    line?: string;
    icon?: IconName;
    /** The buttons that put something here. */
    children?: Snippet;
  };

  let { title, line, icon = "box", children }: Props = $props();
</script>

<!-- Where a list will be, while it has nothing: what is missing, and the way to fill it. -->
<div class="empty comes">
  <span class="icon"><Icon name={icon} size={22} /></span>
  <p><b>{title}</b> {line}</p>
  {#if children}<div class="do">{@render children()}</div>{/if}
</div>

<style>
  .empty {
    display: grid;
    justify-items: center;
    gap: 12px;
    padding: 30px 22px 32px;
    border-radius: var(--r-big);
    background: radial-gradient(75% 100% at 50% 0, var(--panel), #0000);
    text-align: center;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: var(--soft);
    color: var(--acc);
  }
  p {
    max-width: 52ch;
    color: var(--mut);
    line-height: 1.45;
  }
  b {
    display: block;
    color: var(--ink);
    font: 600 21px/1.25 var(--head);
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
    margin-top: 2px;
  }
</style>
