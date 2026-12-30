<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";

  type Props = {
    label: string;
    checked?: boolean;
    hint?: string;
    /** A switch acts at once. A box to tick is for something sent later, in a form. */
    look?: "switch" | "box";
    /** Only the control, for a row that already says what it is about. */
    bare?: boolean;
  } & Omit<HTMLInputAttributes, "checked" | "type" | "id" | "class" | "role">;

  let { label, checked = $bindable(false), hint, look = "switch", bare = false, ...rest }: Props = $props();
  const id = $props.id();
</script>

<div class={["row", look, { bare }]}>
  <input
    {...rest}
    {id}
    type="checkbox"
    role={look === "switch" ? "switch" : undefined}
    aria-describedby={hint ? `${id}-hint` : undefined}
    bind:checked
  />
  <div class={{ unseen: bare }}>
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
    font: 600 var(--label-size) / 26px var(--knob-font);
    cursor: pointer;
  }
  p {
    color: var(--mut);
    font-size: 13.5px;
    line-height: 1.38;
  }
  input {
    flex: none;
    margin: 0;
    cursor: pointer;
  }
  .box input {
    display: grid;
    place-content: center;
    appearance: none;
    width: 20px;
    height: 20px;
    margin-top: 3px;
    border: 2px solid var(--edge);
    border-radius: min(var(--r), 6px);
    background: var(--field);
  }
  .box input::after {
    content: "";
    width: 12px;
    height: 10px;
    background: var(--onfill);
    clip-path: polygon(0 52%, 14% 36%, 38% 62%, 86% 4%, 100% 20%, 38% 96%);
    scale: 0;
    transition: scale var(--quick) var(--ease);
  }
  .switch input {
    position: relative;
    appearance: none;
    width: 46px;
    height: 28px;
    margin-top: -1px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r-pill);
    background: var(--field);
  }
  .switch input::after {
    content: "";
    position: absolute;
    top: 3px;
    left: 3px;
    width: 19px;
    height: 19px;
    border-radius: var(--r-round);
    background: var(--edge);
    transition:
      translate 0.24s var(--ease),
      width 0.24s var(--ease),
      background-color var(--quick);
  }
  .row:hover input:not(:disabled) {
    border-color: var(--ink);
  }
  .row input:checked,
  .row:hover input:checked:not(:disabled) {
    border-color: var(--acc);
    background: var(--fill);
  }
  .box input:checked::after {
    scale: 1;
  }
  .switch input:checked::after {
    background: var(--onfill);
    translate: 18px 0;
  }
  /* The knob gives a little under a finger. */
  .switch input:active:not(:disabled)::after {
    width: 22px;
  }
  .switch input:checked:active:not(:disabled)::after {
    translate: 15px 0;
  }
  .bare {
    position: relative;
    display: grid;
    flex: none;
    place-items: center;
    /* As wide as the switch, or a row cuts off its end. */
    width: 46px;
    height: 44px;
    padding: 0;
  }
  .bare input {
    margin: 0;
  }
  /* All of it can be tapped. */
  .bare input::before {
    content: "";
    position: absolute;
    inset: -12px -4px;
  }
  input:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  @media (forced-colors: active) {
    .row input {
      appearance: auto;
    }
    .row input::after {
      display: none;
    }
  }
</style>
