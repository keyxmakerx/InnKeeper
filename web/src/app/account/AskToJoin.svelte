<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { ApiFailure, askToJoin } from "./api";
  import Doorstep from "./Doorstep.svelte";
  import { Sending } from "./form.svelte";

  type Props = {
    /** Whoever joins this way may use the shared AI. */
    sharedAi: boolean;
    onback: () => void;
  };

  let { sharedAi, onback }: Props = $props();
  let email = $state("");
  let step = $state<"ask" | "sent" | "closed">("ask");
  const sending = new Sending();

  async function send() {
    try {
      await askToJoin(email);
      step = "sent";
    } catch (error) {
      if (!(error instanceof ApiFailure) || error.code !== "not_found") throw error;
      step = "closed";
    }
  }
</script>

{#if step === "sent"}
  <Doorstep title="Look in your mailbox">
    <p>A message to <b>{email}</b> is on its way. Its link makes your account. It works once, for a day.</p>
    <p>
      Nothing after a few minutes? Look among the junk, and check the address. After that, wait a
      little before you ask again.
    </p>
    <div class="actions"><Button look="main" icon="back" onclick={onback}>Back</Button></div>
  </Doorstep>
{:else if step === "closed"}
  <Doorstep title="Sign-up has just closed">
    <p>Nobody can make an account here right now without an invite from whoever runs this server.</p>
    <div class="actions"><Button look="main" icon="back" onclick={onback}>Back</Button></div>
  </Doorstep>
{:else}
  <Doorstep title="Make an account">
    <p>We send you a link to begin with, so that we know the address is yours.</p>
    {#if !sharedAi}
      <Notice title="You bring your own AI">
        Your characters need an AI service to answer, such as OpenRouter or a program on your
        computer. The shared AI of this server is for its members. If somebody here sent you an
        invite, open its link instead.
      </Notice>
    {/if}
    <form onsubmit={(event) => sending.run(event, send)}>
      {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
      <TextField
        label="Email"
        type="email"
        name="email"
        autocomplete="username"
        hint="Whoever runs this server can see it. Other people here cannot."
        required
        bind:value={email}
      />
      <div class="actions">
        <Button look="main" type="submit" busy={sending.busy}>Send me a link</Button>
        <Button icon="back" disabled={sending.busy} onclick={onback}>Back</Button>
      </div>
    </form>
  </Doorstep>
{/if}

<style>
  b {
    overflow-wrap: anywhere;
  }
</style>
