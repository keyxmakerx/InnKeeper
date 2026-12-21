<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";
  import "./control.css";
  import Field from "./Field.svelte";
  import IconButton from "./IconButton.svelte";

  type Props = {
    label: string;
    value?: string;
    /** A password field gets a button that shows what was typed. */
    type?: "text" | "email" | "password" | "url";
    hint?: string;
    error?: string;
  } & Omit<HTMLInputAttributes, "value" | "type" | "id" | "class">;

  let { label, value = $bindable(""), type = "text", hint, error, ...rest }: Props = $props();
  let shown = $state(false);
</script>

<Field {label} {hint} {error}>
  {#snippet control(links)}
    <div class="box">
      <input
        {...rest}
        {...links}
        class={["control", { secret: type === "password" }]}
        type={shown ? "text" : type}
        bind:value
      />
      {#if type === "password"}
        <span class="reveal">
          <IconButton
            icon={shown ? "hide" : "show"}
            label="Show {label.toLowerCase()}"
            pressed={shown}
            onclick={() => (shown = !shown)}
          />
        </span>
      {/if}
    </div>
  {/snippet}
</Field>

<style>
  .box {
    position: relative;
  }
  .secret {
    padding-right: 48px;
  }
  .reveal {
    position: absolute;
    inset: 0 4px 0 auto;
    display: grid;
    place-items: center;
  }
</style>
