<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";
  import "./control.css";
  import Field from "./Field.svelte";
  import IconButton from "./IconButton.svelte";

  type Props = {
    label: string;
    value?: string;
    /**
     * A password and a key are hidden, with a button that shows what was typed.
     * A key, such as one for an AI service, is no password field to the browser:
     * password managers would offer the person's password for it, or save it as one.
     */
    type?: "text" | "email" | "password" | "url" | "key";
    hint?: string;
    error?: string;
  } & Omit<HTMLInputAttributes, "value" | "type" | "id" | "class">;

  let { label, value = $bindable(""), type = "text", hint, error, ...rest }: Props = $props();
  let shown = $state(false);
  const secret = $derived(type === "password" || type === "key");
  /** The last four ask Bitwarden, 1Password, LastPass and Dashlane to leave a key alone. */
  const plainly = {
    autocomplete: "off",
    autocapitalize: "none",
    spellcheck: false,
    "data-bwignore": "true",
    "data-1p-ignore": "true",
    "data-lpignore": "true",
    "data-form-type": "other",
  } as const;
</script>

<Field {label} {hint} {error}>
  {#snippet control(links)}
    <div class="box">
      <input
        {...type === "key" ? plainly : {}}
        {...rest}
        {...links}
        class={["control", { secret, veiled: type === "key" && !shown }]}
        type={shown || type === "key" ? "text" : type}
        bind:value
      />
      {#if secret}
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
  .veiled {
    -webkit-text-security: disc;
  }
  .reveal {
    position: absolute;
    inset: 0 4px 0 auto;
    display: grid;
    place-items: center;
  }
</style>
