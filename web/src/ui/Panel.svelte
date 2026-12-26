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
<section class="panel comes" aria-labelledby="{id}-title">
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
    padding: 18px 20px 20px;
    border-radius: var(--r-big);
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
    width: 36px;
    height: 36px;
    border-radius: var(--r);
    background: var(--soft);
    color: var(--acc);
  }
  .words {
    flex: 1;
    min-width: min(100%, 200px);
  }
  p {
    margin-top: 2px;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.4;
  }
  .in {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
  @media (max-width: 640px) {
    .panel {
      padding: 15px 16px 17px;
    }
  }
</style>
