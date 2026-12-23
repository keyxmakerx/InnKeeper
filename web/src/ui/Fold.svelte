<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import { unfold } from "./motion";
  import Portrait from "./Portrait.svelte";
  import type { Accent } from "./theme";

  type Props = {
    title: string;
    count: number;
    open?: boolean;
    /** A few of who is inside, shown while it is closed. */
    faces?: readonly { name: string; src?: string; accent?: Accent }[];
    /** Of its heading: 2 where it stands beside the sections of a page. */
    level?: 2 | 3;
    children: Snippet;
  };

  let { title, count, open = $bindable(false), faces = [], level = 3, children }: Props = $props();
  const id = $props.id();
</script>

<!-- A group in a long list. What is inside is only made once it opens. -->
<div class={["fold", { open }]}>
  <svelte:element this={`h${level}`}>
    <button type="button" aria-expanded={open} aria-controls="{id}-in" onclick={() => (open = !open)}>
      <span class="title">{title}</span>
      <span class="count">{count}</span>
      <span class="faces">
        {#if !open}
          {#each faces.slice(0, 9) as face, index (index)}<Portrait {...face} size="tiny" />{/each}
        {/if}
      </span>
      <Icon name="next" />
    </button>
  </svelte:element>
  <div id="{id}-in">
    {#if open}<div class="in" transition:unfold>{@render children()}</div>{/if}
  </div>
</div>

<style>
  .fold {
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  button {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 54px;
    text-align: left;
  }
  .title {
    font: 700 19px/1.2 var(--head);
  }
  button:hover .title {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  .count {
    color: var(--mut);
    font-size: 14px;
    font-weight: 500;
  }
  .faces {
    display: flex;
    margin-left: auto;
  }
  button > :global(svg) {
    color: var(--mut);
    transition: rotate 0.28s var(--ease);
  }
  .open button > :global(svg) {
    rotate: 90deg;
  }
  .in {
    padding-bottom: 12px;
  }
  @media (max-width: 640px) {
    .faces > :global(:nth-child(n + 5)) {
      display: none;
    }
  }
</style>
