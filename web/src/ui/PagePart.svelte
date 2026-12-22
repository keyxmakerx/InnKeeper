<script lang="ts">
  import type { Snippet } from "svelte";

  type Props = {
    /** The same as in the `parts` of its `OnePage`. */
    id: string;
    title: string;
    count?: number;
    /** At the end of the line, such as "New person". */
    action?: Snippet;
    children: Snippet;
  };

  let { id, title, count, action, children }: Props = $props();
</script>

<section data-part={id} aria-labelledby="part-{id}">
  <header>
    <h2 id="part-{id}" tabindex="-1">
      {title}{#if count !== undefined}<small>{count.toLocaleString()}</small>{/if}
    </h2>
    <div>{@render action?.()}</div>
  </header>
  {@render children()}
</section>

<style>
  section {
    padding-top: 42px;
  }
  header,
  div {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
  }
  header {
    justify-content: space-between;
    margin-bottom: 10px;
  }
  h2 {
    font-size: 30px;
  }
  small {
    margin-left: 10px;
    color: var(--mut);
    font: 500 17px var(--ui);
  }
  @media (max-width: 640px) {
    section {
      padding-top: 32px;
    }
    h2 {
      font-size: 27px;
    }
  }
</style>
