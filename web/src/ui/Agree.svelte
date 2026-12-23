<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "./Button.svelte";
  import Notice from "./Notice.svelte";
  import Switch from "./Switch.svelte";
  import Terms from "./Terms.svelte";

  type Props = {
    /** On the main button. */
    label: string;
    /** For whoever runs the server. */
    host?: boolean;
    busy?: boolean;
    problem?: string | undefined;
    onagree: (event: Event) => void;
    /** Other buttons beside the main one. */
    children?: Snippet;
  };
  let { label, host = false, busy = false, problem, onagree, children }: Props = $props();
  let adult = $state(false);
  let read = $state(false);
</script>

<!-- The terms in full and two boxes that start empty. The browser itself says which
     one is missing. -->
<Terms {host} />
<form onsubmit={onagree}>
  <div>
    <Switch look="box" label="I am 18 or older, and of age where I live" required bind:checked={adult} />
    <Switch look="box" label="I have read the terms and agree" required bind:checked={read} />
  </div>
  {#if problem}<Notice look="problem">{problem}</Notice>{/if}
  <div class="actions">
    <Button look="main" type="submit" {busy}>{label}</Button>
    {@render children?.()}
  </div>
</form>

<style>
  form {
    padding-top: 12px;
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
</style>
