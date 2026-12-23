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
    /** A secret, but not the password of this site: managers must not save or replace it. */
    notLogin?: boolean;
  } & Omit<HTMLInputAttributes, "value" | "type" | "id" | "class">;

  let { label, value = $bindable(""), type = "text", hint, error, notLogin = false, ...rest }: Props = $props();
  let shown = $state(false);
  let input = $state<HTMLInputElement>();
  const secret = $derived(type === "password" || type === "key");

  // Password managers look for a password field when a form is sent.
  $effect(() => {
    const form = shown ? input?.form : undefined;
    const hide = () => (shown = false);
    form?.addEventListener("submit", hide);
    return () => form?.removeEventListener("submit", hide);
  });

  const PLAIN = { autocomplete: "off", autocapitalize: "none", spellcheck: false } as const;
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
        autocomplete="off"
        {...type === "key" ? PLAIN : {}}
        {...rest}
        {...notLogin || type === "key" ? APART : {}}
        {...links}
        class={["control", { secret, veiled: type === "key" && !shown }]}
        type={shown || type === "key" ? "text" : type}
        bind:value
        bind:this={input}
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
