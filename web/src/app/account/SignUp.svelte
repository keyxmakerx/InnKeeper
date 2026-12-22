<script lang="ts">
  import { onMount } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { passwordStrength } from "../vault";
  import { join, type NewKeys, prepare } from "./account.svelte";
  import { ApiFailure, checkInvite } from "./api";
  import Doorstep from "./Doorstep.svelte";
  import { Sending } from "./form.svelte";
  import { codeWasShown, forgetInvite, noteCodeShown } from "./invite";
  import NewPassword from "./NewPassword.svelte";
  import RecoveryCode from "./RecoveryCode.svelte";
  import { STAY_HINT, STAY_LABEL } from "./words";

  let { invite, onsignin }: { invite: string; onsignin: () => void } = $props();

  let step = $state<"details" | "code" | "invalid">("details");
  let email = $state("");
  let password = $state("");
  let adult = $state(false);
  let trusted = $state(false);
  let weak = $state(false);
  let taken = $state(false);
  let keys = $state.raw<NewKeys>();

  const again = codeWasShown();

  const making = new Sending();
  const joining = new Sending();

  function refused() {
    forgetInvite();
    step = "invalid";
  }

  onMount(async () => {
    try {
      await checkInvite(invite);
    } catch (error) {
      // Any other failure shows up again when the form is sent.
      if (error instanceof ApiFailure && error.code === "not_found") refused();
    }
  });

  async function next() {
    weak = !(await passwordStrength(password, [email])).strong;
    if (weak) return;
    keys = await prepare(email, password, keys);
    taken = false;
    step = "code";
    noteCodeShown();
  }

  async function finish() {
    if (!keys) return;
    try {
      await join(invite, email, keys, trusted);
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      if (error.code === "not_found") refused();
      else if (error.code === "conflict" || error.code === "bad_request") {
        taken = error.code === "conflict";
        making.problem = taken ? undefined : "The server did not accept this email address.";
        step = "details";
      } else throw error;
    }
  }
</script>

{#if step === "invalid"}
  <Doorstep title="This invite no longer works">
    <p>
      An invite works once and ends after 7 days. Ask whoever runs this server for a new one. If
      you already used it, sign in instead.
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
{:else}
  <Doorstep title="Make your account">
    <form onsubmit={(event) => making.run(event, next)}>
      {#if making.problem}<Notice look="problem">{making.problem}</Notice>{/if}
      <TextField
        label="Email"
        type="email"
        autocomplete="username"
        hint="Whoever runs this server can see it. Other people here cannot."
        error={taken ? "There is already an account with this email." : undefined}
        required
        oninput={() => (taken = false)}
        bind:value={email}
      />
      <NewPassword
        personal={[email]}
        error={weak ? "Choose a stronger password. The line below says what is missing." : undefined}
        bind:value={password}
      />
      <div>
        <Switch look="box" label="I am 18 or older" required bind:checked={adult} />
        <Switch look="box" label={STAY_LABEL} hint={STAY_HINT} bind:checked={trusted} />
      </div>
      <div class="actions">
        <Button look="main" type="submit" busy={making.busy}>
          {making.busy ? "Making your keys…" : "Next: your recovery code"}
        </Button>
        <Button disabled={making.busy} onclick={onsignin}>I already have an account</Button>
      </div>
    </form>
  </Doorstep>
{/if}
