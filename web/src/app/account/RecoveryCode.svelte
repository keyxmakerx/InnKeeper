<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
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
  let copied = $state<"yes" | "no">();

  async function copy() {
    copied = await navigator.clipboard.writeText(code).then(
      () => "yes" as const,
      () => "no" as const,
    );
  }

  function download() {
    const text = `InnKeeper recovery code for ${location.host}\n\n${code}\n\nIt opens your stories if you lose your password. Keep it private.\n`;
    const address = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = address;
    link.download = "innkeeper-recovery-code.txt";
    link.click();
    // The browser reads it a moment after the click.
    setTimeout(() => URL.revokeObjectURL(address), 10_000);
  }
</script>

<Doorstep title="Save your recovery code">
  <p>
    If you lose your password, only this code opens your stories. Nobody can look it up for
    you, not even whoever runs this server.
  </p>
  {#if again}
    <Notice look="warning" title="This is a new code">
      The page was reloaded. A code you saved before that does not work, so replace it.
    </Notice>
  {/if}
  <ol aria-label="Recovery code">
    {#each code.split("-") as part, place (place)}<li>{part}</li>{/each}
  </ol>
  <div class="actions">
    <Button icon="copy" onclick={copy}>Copy</Button>
    <Button icon="scroll" onclick={download}>Save as a file</Button>
  </div>
  <p role="status" class="copied">
    {#if copied === "yes"}Copied. Paste it into your password manager or a note only you can read.
    {:else if copied === "no"}Your browser did not allow copying. Save it as a file or write it down.
    {/if}
  </p>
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

<style>
  ol {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    padding: 9px 4px;
    border-radius: var(--r);
    background: var(--mark);
    color: var(--onmark);
    font: 600 20px/1.2 ui-monospace, monospace;
    letter-spacing: 0.06em;
    text-align: center;
  }
  .copied {
    margin-top: -10px;
    color: var(--mut);
    font-size: 14px;
  }
</style>
