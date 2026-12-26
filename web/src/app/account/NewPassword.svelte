<script lang="ts">
  import TextField from "../../ui/TextField.svelte";
  import { type PasswordStrength, passwordStrength, SHORTEST_PASSWORD } from "../vault";

  type Props = {
    label?: string;
    value?: string;
    /** Words an attacker would try first, such as the email address. */
    personal: readonly string[];
    error?: string;
  };

  let { label = "Password", value = $bindable(""), personal, error }: Props = $props();
  let strength = $state.raw<PasswordStrength>();

  $effect(() => {
    let old = false;
    // If the word lists don't load, the check when sending says so.
    passwordStrength(value, personal).then(
      (found) => {
        if (!old) strength = found;
      },
      () => {},
    );
    return () => (old = true);
  });

  // Nearly full would look like good enough, so the last third comes all at once.
  const filled = $derived.by(() => {
    if (!value) return 0;
    return strength?.strong ? 100 : Math.max(4, (strength?.share ?? 0) * 64);
  });
  const verdict = $derived.by(() => {
    if (!value || !strength) return "";
    if (strength.strong) return "Strong enough.";
    if (strength.tooShort) return `At least ${SHORTEST_PASSWORD} characters.`;
    return strength.warning ?? "Still too easy to guess. Add another word or two.";
  });
</script>

<div>
  <TextField
    {label}
    type="password"
    name="new-password"
    autocomplete="new-password"
    hint="At least {SHORTEST_PASSWORD} characters. Four or five unrelated words work well."
    required
    {error}
    bind:value
  />
  <div class={["bar", { strong: strength?.strong && value }]} aria-hidden="true">
    <svg viewBox="0 0 100 1" preserveAspectRatio="none">
      <rect width={filled} height="1" />
    </svg>
  </div>
  <p role="status">{verdict}</p>
</div>

<style>
  .bar {
    height: 5px;
    margin-top: 10px;
    overflow: hidden;
    border-radius: min(var(--r), 3px);
    background: var(--line);
  }
  svg {
    display: block;
    width: 100%;
    height: 100%;
    fill: var(--brass);
  }
  .strong svg {
    fill: var(--ok);
  }
  p {
    min-height: 1.4em;
    margin-top: 4px;
    font-size: 14px;
    line-height: 1.4;
  }
</style>
