<script lang="ts">
  type Props = {
    /** The one somebody is at, counted from 1. */
    at: number;
    of: number;
  };

  let { at, of }: Props = $props();
</script>

<!-- How far somebody is, on something that takes a few pages. -->
<div class="steps">
  <p>Step {at} of {of}</p>
  <div class="track" aria-hidden="true">
    {#each { length: of } as _, index (index)}<i class={{ done: index < at }}></i>{/each}
  </div>
</div>

<style>
  .steps {
    display: grid;
    gap: 10px;
  }
  p {
    color: var(--mut);
    font-size: 14px;
  }
  .track {
    display: grid;
    grid-auto-columns: 1fr;
    grid-auto-flow: column;
    gap: 6px;
  }
  i {
    height: 6px;
    border-radius: var(--r-pill);
    background: var(--groove);
    transition: background-color var(--calm);
  }
  .done {
    background: var(--done, var(--acc));
  }
  @media (forced-colors: active) {
    i {
      border: 1px solid;
    }
    .done {
      background: Highlight;
      forced-color-adjust: none;
    }
  }
</style>
