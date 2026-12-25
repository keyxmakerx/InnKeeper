<script lang="ts">
  import type { Snippet } from "svelte";
  import type { AdminSetupStart } from "../../protocol/AdminSetupStart";
  import type { FirstAdmin } from "../../protocol/FirstAdmin";
  import Agree from "../../ui/Agree.svelte";
  import { AGREED } from "../../ui/Terms.svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import QrCode from "../../ui/QrCode.svelte";
  import TextField from "../../ui/TextField.svelte";
  import CodeField from "../CodeField.svelte";
  import { Sending } from "../form.svelte";
  import Road from "../setup/Road.svelte";
  import Doorway from "./Doorway.svelte";

  type Props = {
    /** One of the steps of setting up a new server. */
    first?: boolean;
    started: AdminSetupStart;
    make: (admin: FirstAdmin) => Promise<void>;
    /** The other way to set up a new server. */
    restore?: () => void;
  };
  let { first = false, started, make, restore }: Props = $props();
  let email = $state("");
  let password = $state("");
  let totp = $state("");
  let step = $state<"terms" | "who" | "lock">("terms");
  const sending = new Sending({
    bad_request: "The server did not accept that. Check the email address, and wait for a new code.",
    not_found:
      "This page was opened again somewhere else, so the picture above no longer counts. Reload and scan the new one.",
    conflict: "There is already an admin with this email address.",
  });

  const groups = $derived(started.secret.match(/.{1,4}/g)?.join(" ") ?? started.secret);
  function on(event: Event) {
    event.preventDefault();
    step = "lock";
  }
</script>

{#snippet page(step: number, title: string, inside: Snippet)}
  {#if first}
    <Road {step} {title}>{@render inside()}</Road>
  {:else}
    <Doorway {title}>{@render inside()}</Doorway>
  {/if}
{/snippet}

{#if step === "terms"}
  {@render page(1, "Before you begin", terms)}
{:else if step === "who"}
  {@render page(1, "Make your admin account", who)}
{:else}
  {@render page(2, "Add a second lock", lock)}
{/if}

{#snippet terms()}
  <Agree
    host
    label="Next"
    onagree={(event) => {
      event.preventDefault();
      step = "who";
    }}
  >
    {#if restore}<Button onclick={restore}>Bring back a backup</Button>{/if}
  </Agree>
{/snippet}

{#snippet who()}
    <p>
      This account looks after the server: who may come in, the AI services, the backups. It cannot
      read anyone's stories, and it does not play. To play, send yourself an invite afterwards.
    </p>
    <form onsubmit={on}>
      <TextField label="Email" type="email" name="email" autocomplete="username" required bind:value={email} />
      <TextField
        label="Password"
        type="password"
        name="new-password"
        autocomplete="new-password"
        hint="At least 14 characters. Four or five unrelated words work well."
        minlength={14}
        maxlength={1024}
        required
        bind:value={password}
      />
      <div class="on">
        <Button look="main" type="submit">Next</Button>
        {#if restore}<Button onclick={restore}>Bring back a backup</Button>{/if}
      </div>
    </form>
{/snippet}

{#snippet lock()}
    <p>
      Each time you sign in, you also type a code from an app on your phone, such as Aegis, Google
      Authenticator or a password manager. Scan this with it:
    </p>
    <form onsubmit={(event) => sending.run(event, () => make({ email, password, totp, agreement: AGREED }))}>
      <div class="scan">
        <QrCode text={started.address} label="QR code for your authenticator app" />
        <p>On this phone already? Type this into the app: <code>{groups}</code></p>
      </div>
      {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
      <CodeField hint="The six digits that the app shows now." bind:value={totp} />
      <div class="on">
        <Button look="main" type="submit" busy={sending.busy}>
          {sending.busy ? "Making the account…" : "Make the account"}
        </Button>
        <Button onclick={() => (step = "who")}>Back</Button>
      </div>
    </form>
{/snippet}

<style>
  .scan {
    display: flex;
    flex-wrap: wrap;
    gap: 14px 22px;
  }
  .scan > :global(svg) {
    width: 190px;
  }
  .scan p {
    flex: 1 1 180px;
    align-self: center;
    color: var(--mut);
  }
  code {
    display: block;
    margin-top: 6px;
    color: var(--ink);
    font-size: 15px;
    overflow-wrap: anywhere;
    user-select: all;
  }
</style>
