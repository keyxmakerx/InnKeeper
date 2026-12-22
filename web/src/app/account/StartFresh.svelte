<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { PasskeyInfo } from "../../protocol/PasskeyInfo";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { newPassword, type PasswordKeys, VaultError } from "../vault";
  import { type FreshStart, freshStart, type FreshWay, orSignedOut } from "./account.svelte";
  import { type Account, ApiFailure } from "./api";
  import CodeCard from "./CodeCard.svelte";
  import { Sending } from "./form.svelte";
  import NewPassword from "./NewPassword.svelte";
  import { dropProof, type Proof, prove, proving, Who } from "./security/proof.svelte";
  import WhoFields from "./security/WhoFields.svelte";
  import { proofWords } from "./security/words";

  type Props = {
    account: Account;
    /** What they signed in with a moment ago. Then nothing else is asked. */
    password?: PasswordKeys | undefined;
    /** Their passkeys, where they are known. */
    keys?: readonly PasskeyInfo[];
    /** The server's id of the passkey that the browser calls so. */
    which?: (credential: string) => string | undefined;
    /** How many ways still open the stories. */
    ways?: number;
  };

  let { account, password, keys = [], which, ways = 0 }: Props = $props();

  let asking = $state(false);
  let sure = $state("");
  let step = $state<"why" | "who" | "code">("why");
  let next = $state("");
  let fresh = $state.raw<FreshStart>();
  let saved = $state(false);
  let askAgain = $state(false);
  const who = new Who(untrack(() => account));
  const passkey = $derived(keys.some(({ unlocks }) => unlocks));
  /** A passkey opens the new lock by itself only if there is no password. */
  const choose = $derived(!password && (account.password || !passkey));
  const sending = new Sending(() => ({
    ...proofWords(who, account.authenticator),
    too_large: "This account was started fresh too often lately. Try again tomorrow.",
  }));

  async function wayFrom(proof: Proof | undefined): Promise<FreshWay> {
    if (password) return { password };
    if (choose) return { password: await newPassword(next, [account.email]) };
    const id = proof?.credential && which?.(proof.credential);
    if (!id || !proof.unlocker) throw new VaultError("wrong_unlock");
    return { passkey: { id, unlocker: proof.unlocker } };
  }

  const make = () =>
    orSignedOut(async () => {
      const proof = password ? undefined : await prove(account, who);
      who.clear();
      try {
        const way = await wayFrom(proof);
        fresh = await freshStart(account, way);
        step = "code";
      } finally {
        if (step !== "code" || choose) dropProof(proof);
      }
    });

  async function begin() {
    try {
      if (askAgain) await orSignedOut(() => proving(account, who, async () => {}));
      await fresh?.begin();
    } catch (error) {
      if (error instanceof ApiFailure && error.code === "confirm_needed") askAgain = true;
      throw error;
    } finally {
      who.clear();
    }
  }

  onDestroy(() => {
    // The door still needs the one it gave.
    if (!password) fresh?.drop();
  });
</script>

{#if step === "why"}
  <div class="why">
    <p>
      You begin again with an empty InnKeeper. What you have now stays, locked, in case you find a way
      in after all.
    </p>
    <p>
      If you play in a story with other people, you need a new link to come back to it. Those that you
      host stand still for everybody.
    </p>
    <div><Button look="danger" onclick={() => (asking = true)}>Start fresh</Button></div>
  </div>
{:else}
  <form onsubmit={(event) => sending.run(event, step === "who" ? make : begin)}>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    {#if step === "who"}
      {#if !password}<WhoFields {account} {who} {passkey} />{/if}
      {#if choose}
        <NewPassword label="New password" personal={[account.email]} bind:value={next} />
      {/if}
      <div class="actions">
        <Button look="main" type="submit" busy={sending.busy}>Next: your new recovery code</Button>
      </div>
    {:else if fresh}
      <p>This is your new recovery code. Keep the old one too: only it opens what you have now.</p>
      <CodeCard code={fresh.code} />
      <Switch
        look="box"
        label="I have saved this code"
        hint="It is not shown again."
        required
        bind:checked={saved}
      />
      {#if askAgain}<WhoFields {account} {who} {passkey} />{/if}
      <div class="actions">
        <Button look="danger" type="submit" busy={sending.busy}>Lock everything and begin again</Button>
      </div>
    {/if}
  </form>
{/if}

<Dialog bind:open={asking} title="Start fresh?">
  <p>
    Everything you have here is locked away until you find your old password, a passkey or the recovery
    code. Nobody else can open it for you.
  </p>
  <div class="gap">
    <TextField label="Type start fresh to go on" autocomplete="off" bind:value={sure} />
  </div>
  {#if ways > 0}
    <Notice>
      You still have {ways === 1 ? "a way" : `${ways} ways`} in. Most people never need this.
    </Notice>
  {/if}
  {#snippet actions()}
    <Button onclick={() => (asking = false)}>Keep my stories</Button>
    <Button
      look="danger"
      disabled={sure.trim().toLowerCase() !== "start fresh"}
      onclick={async () => {
        asking = false;
        step = "who";
        // Nothing left to ask.
        if (password) await sending.run(new Event("submit"), make);
      }}
    >
      Start fresh
    </Button>
  {/snippet}
</Dialog>

<style>
  .why {
    display: grid;
    gap: 14px;
  }
  .gap {
    margin: 16px 0;
  }
</style>
