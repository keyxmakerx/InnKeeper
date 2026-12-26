<script lang="ts">
  import type { Snippet } from "svelte";

  type Props = {
    title: string;
    /** Under the title: what this part is for, in one sentence. */
    line?: string;
    /** At the end of the title's line, such as "Invite someone". */
    action?: Snippet;
    children: Snippet;
  };

  let { title, line, action, children }: Props = $props();
  const id = $props.id();
</script>

<!-- What belongs together on an admin page, straight on the page and without a box. -->
<section aria-labelledby="{id}-title">
  <header>
    <div>
      <h2 id="{id}-title">{title}</h2>
      {#if line}<p>{line}</p>{/if}
    </div>
    {@render action?.()}
  </header>
  <div class="in">{@render children()}</div>
</section>

<style>
  section {
    width: 100%;
    min-width: 0;
    max-width: 720px;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 16px;
    margin-bottom: 12px;
  }
  header p {
    margin-top: 2px;
    color: var(--mut);
    font-size: 14px;
  }
  .in {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
</style>
