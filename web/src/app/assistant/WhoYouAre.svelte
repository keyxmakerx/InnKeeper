<script lang="ts">
  import "../../ui/control.css";
  import Button from "../../ui/Button.svelte";
  import Field from "../../ui/Field.svelte";

  /** `onsay` gets the answer of the person, in their words or as they pressed it. */
  let { of, onsay }: { of: string; onsay: (answer: string) => void } = $props();

  const LIKELY = ["a stranger", "an old friend", "family", "somebody they work with"];
  const LONGEST = 300;
  let text = $state("");
  let form: HTMLFormElement;
  $effect(() => form.querySelector("input")?.focus());
</script>

<form
  bind:this={form}
  onsubmit={(event) => {
    event.preventDefault();
    if (text.trim()) onsay(text.trim());
  }}
>
  <Field label="Who are you to {of}?" hint="It changes only how the story begins.">
    {#snippet control(links)}
      <span class="box">
        <input {...links} class="control" autocomplete="off" maxlength={LONGEST} placeholder="The new tenant upstairs" bind:value={text} />
        <Button type="submit" look="main" small aria-disabled={!text.trim()}>Say it</Button>
      </span>
    {/snippet}
  </Field>
  <div class="likely" role="group" aria-label="Likely answers">
    {#each LIKELY as answer (answer)}
      <Button small onclick={() => onsay(answer)}>{answer[0]!.toUpperCase() + answer.slice(1)}</Button>
    {/each}
  </div>
</form>

<style>
  form {
    display: grid;
    gap: 10px;
    margin-top: 12px;
  }
  .box,
  .likely {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  input {
    flex: 1 1 180px;
    min-width: 0;
  }
</style>
