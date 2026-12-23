<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
  import CodeCard from "./CodeCard.svelte";
  import Doorstep from "./Doorstep.svelte";
  import type { Sending } from "./form.svelte";

  type Props = {
    code: string;
    /** Another code was shown before the page reloaded. */
    again: boolean;
    sending: Sending;
    onback: () => void;
    onsaved: (event: Event) => void;
  };

  let { code, again, sending, onback, onsaved }: Props = $props();
  let saved = $state(false);
</script>

<Doorstep title="Save your recovery code">
  <p>
    If you lose your password and your passkeys, only this code opens your stories. It does not sign
    you in: for that you get a link for a new password first, by email or from whoever runs this
    server. Nobody can look the code up for you, not even they.
  </p>
  {#if again}
    <Notice look="warning" title="This is a new code">
      The page was reloaded. A code you saved before that does not work, so replace it.
    </Notice>
  {/if}
  <CodeCard {code} />
  <form onsubmit={onsaved}>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    <Switch
      look="box"
      label="I have saved this code"
      hint="It is not shown again."
      required
      bind:checked={saved}
    />
    <div class="actions">
      <Button look="main" type="submit" busy={sending.busy}>
        {sending.busy ? "Opening your room…" : "Make my account"}
      </Button>
      <Button icon="back" disabled={sending.busy} onclick={onback}>Back</Button>
    </div>
  </form>
</Doorstep>
