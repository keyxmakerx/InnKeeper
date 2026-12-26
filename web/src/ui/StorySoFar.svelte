<script lang="ts">
  import Icon from "./Icon.svelte";
  import KnownBy from "./KnownBy.svelte";
  import type { Accent } from "./theme";

  type Part = { id: string; when: string; text: string; knows: readonly string[] };
  type Props = {
    /** Oldest first. */
    parts: readonly Part[];
    people: readonly { id: string; name: string; src?: string; accent?: Accent }[];
    /** Opens one, to correct it. */
    onopen?: (id: string) => void;
    faceless?: boolean;
  };

  let { parts, people, onopen, faceless = false }: Props = $props();
</script>

<!-- What happened, along a line. -->
<ol>
  {#each parts as { id, when, text, knows } (id)}
    <li>
      <div class="when">{when}</div>
      <p>{text}</p>
      <div class="end">
        {#if !faceless}<KnownBy {people} {knows} />{/if}
        {#if onopen}<button type="button" aria-label="Change {when}" onclick={() => onopen(id)}><Icon name="edit" /></button>{/if}
      </div>
    </li>
  {/each}
</ol>

<style>
  ol {
    margin: 10px 0 0 5px;
    border-left: 2px solid var(--brass);
    border-image: linear-gradient(#0000, var(--brass) 16% 84%, #0000) 1;
  }
  li {
    position: relative;
    display: grid;
    grid-template-columns: 112px minmax(0, 1fr) auto;
    align-items: start;
    gap: 14px;
    padding: 10px 4px 10px 20px;
  }
  li::before {
    content: "";
    position: absolute;
    top: 17px;
    left: -6px;
    width: 10px;
    height: 10px;
    border-radius: var(--r-round);
    background: var(--brass);
  }
  p {
    overflow-wrap: anywhere;
  }
  .when {
    color: var(--mut);
    font-size: 14px;
    font-weight: 600;
    line-height: 1.7;
  }
  .end {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  button {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    margin: -8px 0;
    border-radius: var(--r);
    color: var(--mut);
  }
  button:hover {
    background: var(--soft);
  }
  @media (max-width: 640px) {
    li {
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 2px 10px;
    }
    .when {
      grid-column: 1 / -1;
    }
  }
</style>
