<script lang="ts">
  /** Letters that two people compare, by phone or in person. */
  let { letters }: { letters: string } = $props();
  const parts = $derived(letters.match(/.{1,3}/g) ?? []);
</script>

<!-- In groups of three, and read aloud letter by letter. -->
<p><span class="unseen">Code: {[...letters].join(" ")}</span>{#each parts as part, index (index)}<span aria-hidden="true">{part}</span>{/each}</p>

<style>
  p {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 14px;
    width: fit-content;
    margin: 12px 0;
    padding: 10px 18px;
    border-radius: var(--r);
    background: var(--mark);
    color: var(--onmark);
    font: 700 25px/1.2 var(--ui);
    letter-spacing: 0.12em;
  }
</style>
