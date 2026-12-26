<script lang="ts" module>
  /** What a control needs so that its label, hint and error are read with it. */
  export type FieldLinks = {
    id: string;
    "aria-describedby": string | undefined;
    "aria-invalid": true | undefined;
  };
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  type Props = {
    label: string;
    /** Read aloud only, under a heading that already says it. */
    unseen?: boolean;
    hint?: string;
    /** What is wrong and how to put it right. */
    error?: string;
    /** Sits at the end of the label's line, such as a slider's value. */
    beside?: Snippet;
    control: Snippet<[FieldLinks]>;
  };

  let { label, unseen = false, hint, error, beside, control }: Props = $props();
  const id = $props.id();
  const describedBy = $derived(
    [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined,
  );
</script>

<div class="field">
  <div class={unseen ? "unseen" : "top"}>
    <label for={id}>{label}</label>
    {@render beside?.()}
  </div>
  {@render control({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
  {#if hint}<p id="{id}-hint" class="hint">{hint}</p>{/if}
  <div role="alert">
    {#if error}<p id="{id}-error" class="error"><Icon name="warning" size={16} />{error}</p>{/if}
  </div>
</div>

<style>
  .field {
    position: relative;
    min-width: 0;
  }
  .top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 5px;
  }
  label {
    font: 600 var(--label-size) / 1.3 var(--knob-font);
  }
  .hint,
  .error {
    margin-top: 5px;
    font-size: 13.5px;
    line-height: 1.38;
  }
  .hint {
    color: var(--mut);
  }
  .error {
    display: flex;
    gap: 6px;
    color: var(--bad);
    font-weight: 600;
  }
  .error :global(svg) {
    margin-top: 2px;
  }
</style>
