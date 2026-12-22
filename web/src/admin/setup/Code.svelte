<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import TextField from "../../ui/TextField.svelte";
  import * as api from "../api";
  import { Sending } from "../form.svelte";
  import Road from "./Road.svelte";

  type Props = {
    /** The one address where the setup can happen, if the settings name it. */
    only: string | null;
    begun: (steps: api.FirstSteps) => void;
  };
  let { only, begun }: Props = $props();
  let code = $state("");
  const sending = new Sending({
    unauthorized: "That is not the code. Check for a missing or extra character.",
  });

  const begin = async () => begun(await api.beginSetup(code));
</script>

<!-- Without encryption a password would travel in the open, and the app cannot lock stories. -->
{#if only && only !== location.origin}
  <Road step={0} title="Open the inn at its own address">
    <p>
      The compose file says that the admin pages are at <strong>{only}</strong>. The setup works only
      there.
    </p>
    <div class="on"><Button look="main" href="{only}/admin">Go there</Button></div>
  </Road>
{:else if !isSecureContext}
  <Road step={0} title="Open the inn at its own address">
    <p>
      You are at <strong>{location.host}</strong>, where nothing on the way is encrypted. InnKeeper
      needs an address that begins with <strong>https</strong>.
    </p>
    <Notice>
      Point your reverse proxy at this server, then open that address. You come back to this page
      there, and the address you use becomes the inn's own.
    </Notice>
  </Road>
{:else}
  <Road step={0} title="Welcome. Let's open your inn.">
    <p>Type your setup code, so that no stranger can get here before you.</p>
    <form onsubmit={(event) => sending.run(event, begin)}>
      {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
      <TextField
        label="Setup code"
        hint="You chose it in your compose file. If you left it empty there, the container's log shows one."
        autocomplete="off"
        autocapitalize="none"
        spellcheck={false}
        required
        bind:value={code}
      />
      <p class="quiet">
        {#if only}
          The admin pages are at <strong>{only}</strong>, as your compose file says.
        {:else}
          The inn's address will be <strong>{location.origin}</strong>, where you are now. Everybody
          uses it, and passkeys work only there.
        {/if}
      </p>
      <div class="on">
        <Button look="main" type="submit" busy={sending.busy}>Begin</Button>
      </div>
    </form>
  </Road>
{/if}

<style>
  .quiet {
    color: var(--mut);
    overflow-wrap: anywhere;
  }
</style>
