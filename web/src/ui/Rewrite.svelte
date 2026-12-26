<script lang="ts" module>
  export type Length = "same" | "shorter" | "longer";
</script>

<script lang="ts">
  import IconButton from "./IconButton.svelte";

  let { onwrite }: { onwrite: (length: Length) => void } = $props();
  let open = $state(false);

  const ways: { length: Length; label: string }[] = [
    { length: "same", label: "Again" },
    { length: "shorter", label: "Shorter" },
    { length: "longer", label: "Longer" },
  ];
</script>

<!-- Writes a reply once more, as another version of it. -->
<IconButton icon="retry" label="Write again" aria-expanded={open} onclick={() => (open = !open)} />
{#if open}
  <div role="group" aria-label="Write it again">
    {#each ways as { length, label } (length)}
      <button
        type="button"
        onclick={() => {
          open = false;
          onwrite(length);
        }}>{label}</button
      >
    {/each}
  </div>
{/if}

<style>
  div {
    display: flex;
    flex: 1 0 100%;
    gap: 6px;
    justify-content: flex-end;
    order: 1;
    padding: 4px 9px 8px;
  }
  button {
    min-height: 34px;
    padding: 0 14px;
    border: 1.5px solid #0000;
    border-radius: var(--r);
    background: var(--knob);
    color: var(--onknob);
    box-shadow: var(--low);
    font-size: 15px;
    font-weight: 600;
  }
  button:hover {
    background: var(--knob-over);
  }
  @media (max-width: 640px) {
    button {
      min-height: 44px;
    }
  }
</style>
