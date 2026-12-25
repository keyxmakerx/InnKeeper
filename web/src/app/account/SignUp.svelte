<script lang="ts">
  import { onMount } from "svelte";
  import Agree from "../../ui/Agree.svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Segments from "../../ui/Segments.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { passwordStrength } from "../vault";
  import { firstPasskey, join, type NewKeys, prepare } from "./account.svelte";
  import { ApiFailure, checkInvite } from "./api";
  import Doorstep from "./Doorstep.svelte";
  import { Sending } from "./form.svelte";
  import { codeWasShown, forgetInvite, noteCodeShown } from "./invite";
  import { type UsedPasskey, passkeysWork } from "./passkeys";
  import NewPassword from "./NewPassword.svelte";
  import RecoveryCode from "./RecoveryCode.svelte";
  import { STAY_HINT, STAY_LABEL } from "./words";

  let { invite, onsignin }: { invite: string; onsignin: () => void } = $props();

  let step = $state<"terms" | "details" | "try" | "code" | "invalid">("terms");
  let email = $state("");
  /** The link was sent to this address and works for no other. */
  let bound = $state(false);
  let password = $state("");
  let by = $state<"password" | "passkey">("password");
  /** Asks for the new passkey, once it is made. */
  let ask: (() => Promise<UsedPasskey>) | undefined;
  let passkey = $state.raw<UsedPasskey>();
  let trusted = $state(false);
  let weak = $state(false);
  let taken = $state(false);
  let keys = $state.raw<NewKeys>();

  const again = codeWasShown();

  const making = new Sending();
  const joining = new Sending({ unauthorized: "The server refused this passkey. Go back and try again." });

  /** A passkey that cannot unlock needs a password beside it. */
  const asksPassword = $derived(by === "password" || (passkey && !passkey.unlocker));

  function agreed(event: Event) {
    event.preventDefault();
    step = "details";
  }

  function refused() {
    forgetInvite();
    step = "invalid";
  }

  onMount(async () => {
    try {
      const only = await checkInvite(invite);
      if (only !== null) [email, bound] = [only, true];
    } catch (error) {
      // Any other failure shows up again when the form is sent.
      if (error instanceof ApiFailure && error.code === "not_found") refused();
    }
  });

  async function next() {
    if (by === "passkey" && !passkey) {
      ask ??= await firstPasskey(invite, email);
      step = "try";
      return;
    }
    weak = false;
    if (asksPassword) {
      weak = !(await passwordStrength(password, [email])).strong;
      if (weak) return;
    }
    keys = await prepare(
      email,
      {
        password: asksPassword ? password : undefined,
        passkey: by === "passkey" ? passkey : undefined,
      },
      keys,
    );
    taken = false;
    step = "code";
    noteCodeShown();
  }

  async function tryPasskey() {
    passkey = await ask?.();
    step = "details";
    if (passkey?.unlocker) await next();
  }

  /** The invite is used up, or making the account took more than half an hour. */
  async function tooLate() {
    try {
      await checkInvite(invite);
    } catch {
      return refused();
    }
    ask = undefined;
    passkey = undefined;
    making.problem =
      "That took too long, so the server no longer knows your passkey. Delete it from your device and make a new one.";
    step = "details";
  }

  async function finish() {
    if (!keys) return;
    try {
      await join(invite, email, keys, trusted);
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      if (error.code === "not_found") await (keys.passkey ? tooLate() : refused());
      else if (error.code === "conflict" || error.code === "bad_request") {
        taken = error.code === "conflict";
        making.problem = taken ? undefined : "The server did not accept this email address.";
        step = "details";
      } else throw error;
    }
  }
</script>

{#if step === "terms"}
  <Doorstep title="Before you come in">
    <Agree label="Next: your account" onagree={agreed}>
      <Button onclick={onsignin}>I already have an account</Button>
    </Agree>
  </Doorstep>
{:else if step === "invalid"}
  <Doorstep title="This invite no longer works">
    <p>
      An invite works once and only for some days. Ask whoever runs this server for a new one. If you
      asked for the link yourself, you can do that again on the page where you sign in. If you
      already used it, sign in instead.
    </p>
    <div class="actions"><Button look="main" onclick={onsignin}>Sign in</Button></div>
  </Doorstep>
{:else if step === "code" && keys}
  <RecoveryCode
    code={keys.code}
    {again}
    sending={joining}
    onback={() => (step = "details")}
    onsaved={(event) => joining.run(event, finish)}
  />
{:else if step === "try"}
  <Doorstep title="Now use it once">
    <p>
      Your passkey is made. Before anything depends on it, use it once, so that we know it opens
      your stories and not only signs you in.
    </p>
    <form onsubmit={(event) => making.run(event, tryPasskey)}>
      {#if making.problem}<Notice look="problem">{making.problem}</Notice>{/if}
      <div class="actions">
        <Button look="main" icon="key" type="submit" busy={making.busy}>Use my passkey</Button>
        <Button icon="back" disabled={making.busy} onclick={() => (step = "details")}>Back</Button>
      </div>
    </form>
  </Doorstep>
{:else}
  <Doorstep title="Make your account">
    <form onsubmit={(event) => making.run(event, next)}>
      {#if making.problem}<Notice look="problem">{making.problem}</Notice>{/if}
      <TextField
        label="Email"
        type="email"
        name="email"
        autocomplete="username"
        hint={bound
          ? "The link was sent to this address, so it belongs to your account."
          : "Whoever runs this server can see it. Other people here cannot."}
        readonly={bound}
        error={taken ? "There is already an account with this email." : undefined}
        required
        oninput={() => (taken = false)}
        bind:value={email}
      />
      {#if passkeysWork()}
        <Segments
          label="Sign in with"
          options={[
            { value: "password", label: "A password" },
            { value: "passkey", label: "A passkey" },
          ]}
          bind:value={by}
        />
      {/if}
      {#if by === "passkey"}
        {#if !passkey}
          <p>
            Your fingerprint, face or device PIN, with nothing to remember. You can add a password
            or a second passkey later.
          </p>
        {:else if !passkey.unlocker}
          <Notice title="This passkey needs a password beside it">
            It signs you in, but it can't open your stories. Choose a password for that.
          </Notice>
        {:else}
          <p>Your passkey is ready.</p>
        {/if}
      {/if}
      {#if asksPassword}
        <NewPassword
          personal={[email]}
          error={weak ? "Choose a stronger password. The line below says what is missing." : undefined}
          bind:value={password}
        />
      {/if}
      <div>
        <Switch look="box" label={STAY_LABEL} hint={STAY_HINT} bind:checked={trusted} />
      </div>
      <div class="actions">
        <Button look="main" type="submit" busy={making.busy}>
          {#if by === "passkey" && !passkey}
            {making.busy ? "Waiting for your device…" : "Next: make a passkey"}
          {:else}
            {making.busy ? "Making your keys…" : "Next: your recovery code"}
          {/if}
        </Button>
        <Button disabled={making.busy} onclick={onsignin}>I already have an account</Button>
      </div>
    </form>
  </Doorstep>
{/if}
