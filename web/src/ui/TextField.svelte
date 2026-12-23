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
    /** A secret, but not the password of this site: managers must not save or replace it. */
    notLogin?: boolean;
  } & Omit<HTMLInputAttributes, "value" | "type" | "id" | "class">;

  let { label, value = $bindable(""), type = "text", hint, error, notLogin = false, ...rest }: Props = $props();
  let shown = $state(false);
  let input = $state<HTMLInputElement>();

  // Password managers look for a password field when a form is sent.
  $effect(() => {
    const form = shown ? input?.form : undefined;
    const hide = () => (shown = false);
    form?.addEventListener("submit", hide);
    return () => form?.removeEventListener("submit", hide);
  });

  /** The ways Bitwarden, 1Password, LastPass and Dashlane are told to stay away. */
  const APART = {
    "data-bwignore": "true",
    "data-1p-ignore": "true",
    "data-lpignore": "true",
    "data-form-type": "other",
  };
</script>

<Field {label} {hint} {error}>
  {#snippet control(links)}
    <div class="box">
      <input
        {...rest}
        {...notLogin ? APART : {}}
        {...links}
        class={["control", { secret: type === "password" }]}
        type={shown ? "text" : type}
        bind:value
        bind:this={input}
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
