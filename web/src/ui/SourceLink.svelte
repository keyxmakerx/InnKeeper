<script lang="ts">
  import Dialog from "./Dialog.svelte";
  import Terms from "./Terms.svelte";

  const source: string = __SOURCE__;
  let reading = $state(false);
</script>

<!-- The licence asks that everyone who uses InnKeeper can get its source code. The terms
     are here too, so that they can be read before joining and at any time after. -->
<p>
  InnKeeper is free software under the AGPL.
  <span>
    <a href={source} target="_blank" rel="noopener noreferrer">Source code</a>
    <button type="button" aria-haspopup="dialog" onclick={() => (reading = true)}>Terms</button>
  </span>
</p>

<Dialog bind:open={reading} title="Terms" wide><Terms /></Dialog>

<style>
  p {
    color: var(--mut);
    font-size: 14px;
  }
  /* On a narrow page both go to the next line together. */
  span {
    white-space: nowrap;
  }
  a,
  button {
    color: inherit;
    /* Easier to hit with a thumb. Being inline, it moves nothing. */
    padding-block: 12px;
  }
  button {
    margin-left: 10px;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
</style>
