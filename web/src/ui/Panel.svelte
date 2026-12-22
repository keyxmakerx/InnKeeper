<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons";

  type Props = {
    title: string;
    /** Under the title: what this group is for, in one sentence. */
    line?: string;
    icon?: IconName;
    /** At the end of the title's line, such as "Add a service". */
    action?: Snippet;
    children: Snippet;
  };

  let { title, line, icon, action, children }: Props = $props();
  const id = $props.id();
</script>

<!-- Things that belong together, on a surface of their own. -->
<section class="panel" aria-labelledby="{id}-title">
  <header>
    {#if icon}<span class="icon"><Icon name={icon} size={20} /></span>{/if}
    <div class="words">
      <h2 id="{id}-title">{title}</h2>
      {#if line}<p>{line}</p>{/if}
    </div>
    {#if action}<div class="action">{@render action()}</div>{/if}
  </header>
  <div class="in">{@render children()}</div>
</section>

<style>
  .panel {
    width: 100%;
    min-width: 0;
    padding: 20px 22px 22px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--panel);
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 14px;
    margin-bottom: 14px;
  }
  .icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 38px;
    height: 38px;
    border-radius: 8px;
    background: var(--soft);
    color: var(--acc);
  }
  .words {
    flex: 1;
    min-width: min(100%, 200px);
  }
  h2 {
    font-size: 23px;
  }
  p {
    margin-top: 2px;
    color: var(--mut);
    font-size: 15px;
    line-height: 1.4;
  }
  .in {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
  @media (max-width: 640px) {
    .panel {
      padding: 16px 16px 18px;
    }
    h2 {
      font-size: 21px;
    }
  }
</style>
