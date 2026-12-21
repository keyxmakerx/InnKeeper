<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";

  type Props = {
    label: string;
    checked?: boolean;
    hint?: string;
    /** A switch acts at once. A box to tick is for something sent later, in a form. */
    look?: "switch" | "box";
  } & Omit<HTMLInputAttributes, "checked" | "type" | "id" | "class" | "role">;

  let { label, checked = $bindable(false), hint, look = "switch", ...rest }: Props = $props();
  const id = $props.id();
</script>

<div class={["row", look]}>
  <input
    {...rest}
    {id}
    type="checkbox"
    role={look === "switch" ? "switch" : undefined}
    aria-describedby={hint ? `${id}-hint` : undefined}
    bind:checked
  />
  <div>
    <label for={id}>{label}</label>
    {#if hint}<p id="{id}-hint">{hint}</p>{/if}
  </div>
</div>

<style>
  .row {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 9px 0;
  }
  .switch {
    flex-direction: row-reverse;
    justify-content: space-between;
  }
  label {
    display: block;
    font-weight: 600;
    line-height: 26px;
    cursor: pointer;
  }
  p {
    color: var(--mut);
    font-size: 14px;
    line-height: 1.4;
  }
  input {
    flex: none;
    margin: 0;
    cursor: pointer;
  }
  .box input {
    width: 20px;
    height: 20px;
    margin-top: 3px;
    accent-color: var(--acc);
  }
  .switch input {
    position: relative;
    appearance: none;
    width: 46px;
    height: 26px;
    border-radius: 13px;
    background: var(--edge);
  }
  .switch input::after {
    content: "";
    position: absolute;
    top: 3px;
    left: 3px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--panel);
    transition: translate 0.15s;
  }
  .switch input:checked {
    background: var(--acc);
  }
  .switch input:checked::after {
    translate: 20px 0;
  }
  input:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  @media (forced-colors: active) {
    .switch input {
      border: 1px solid;
    }
    .switch input::after {
      background: CanvasText;
    }
  }
</style>
