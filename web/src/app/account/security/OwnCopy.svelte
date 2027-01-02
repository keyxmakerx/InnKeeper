<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import Button from "../../../ui/Button.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import { address } from "../../shell/address";
  import { makeCopy, type Missing } from "../../backup/save";
  import type { Data } from "../../data";
  import type { OpenVault } from "../../vault";
  import { orSignedOut } from "../account.svelte";
  import type { Account } from "../api";
  import { Sending } from "../form.svelte";
  import BringBack from "./BringBack.svelte";
  import { proving, waysIn, Who } from "./proof.svelte";
  import WhoFields from "./WhoFields.svelte";
  import { amount, proofWords } from "./words";

  type Props = {
    account: Account;
    passkey: boolean;
    data: Data;
    vault: OpenVault;
    onclose: () => void;
  };

  /** Saves everything into one locked file, and brings one back. */
  let { account, passkey, data, vault, onclose }: Props = $props();

  let step = $state<"what" | "who" | "done" | "back">("what");
  let progress = $state("");
  let made = $state.raw<{ url: string; name: string; password: boolean; what: string; missing: Missing }>();
  const who = new Who(untrack(() => account));
  const sending = new Sending(() => proofWords(who, account.authenticator));
  const gone = new AbortController();

  const save = () =>
    orSignedOut(async () => {
      progress = "";
      const ways = await proving(account, who, (proof) => waysIn(account, proof)).finally(() => who.clear());
      const { file, records, pictures, missing } = await makeCopy(
        data,
        vault,
        ways,
        (now) => (progress = `Saved so far: ${amount(now.records, now.pictures)}`),
        gone.signal,
      );
      gone.signal.throwIfAborted();
      const day = new Date().toLocaleDateString("sv");
      made = {
        url: URL.createObjectURL(file),
        name: `innkeeper-${day}.innkeeper`,
        password: ways.some(({ kind }) => kind === "password"),
        what: amount(records, pictures),
        missing,
      };
      step = "done";
    });

  function drop() {
    if (made) URL.revokeObjectURL(made.url);
    made = undefined;
  }

  onDestroy(() => {
    gone.abort();
    drop();
  });
</script>

{#if step === "back"}
  <BringBack {data} {vault} {onclose} />
{:else if step === "what"}
  <div class="lines">
    <p>
      All your stories, characters and pictures in one locked file. It opens with the same password or
      recovery code as today, also on another server.
    </p>
    <div class="row">
      <Button look="main" onclick={() => (step = "who")}>Save a copy</Button>
      <Button onclick={() => (step = "back")}>Bring one back</Button>
    </div>
  </div>
{:else if step === "who"}
  <form onsubmit={(event) => sending.run(event, save)}>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    <WhoFields {account} {who} {passkey} />
    {#if account.password && who.by === "passkey"}
      <p>With a passkey, only your recovery code opens the file. Use your password to have it open the file too.</p>
    {/if}
    <p role="status">{sending.busy ? progress : ""}</p>
    <div class="actions">
      <Button look="main" type="submit" busy={sending.busy}>
        {sending.busy ? "Putting it together…" : "Put my copy together"}
      </Button>
      <Button onclick={onclose}>Cancel</Button>
    </div>
  </form>
{:else if made}
  <div class="lines">
    <p role="status"><b>Your copy is ready.</b> {made.what}.</p>
    {#if made.missing.locked > 0}
      <Notice look="warning" title="What is locked is not in it">
        {amount(made.missing.locked, 0)} from before you started fresh. Use "Open what is locked" on this
        page, and then save a new copy.
      </Notice>
    {/if}
    {#if made.missing.trash > 0}
      <p>
        {made.missing.trash === 1 ? "One thing in the trash can is" : `${made.missing.trash.toLocaleString()} things in the trash can are`}
        not in it. <a href={address.trash}>Bring back</a> what you want to have in a copy.
      </p>
    {/if}
    {#if made.missing.damaged + made.missing.pictures > 0}
      <Notice look="warning" title="Not everything is in it">
        Damaged, so that nobody can open it: {amount(made.missing.damaged, made.missing.pictures)}.
      </Notice>
    {/if}
    <p>
      It opens with {made.password ? "your password or your recovery code of today" : "your recovery code of today"},
      also after you change {made.password ? "them" : "it"} here. That is true for anybody who has the file,
      so keep {made.password ? "one of them" : "the code"} too, but in another place.
    </p>
    <p>
      Try your code once: choose "Bring one back" with this file, and stop when you see what is in it.
      Nothing changes until then.
    </p>
    <div class="row">
      <Button look="main" href={made.url} download={made.name}>Save the file</Button>
      <Button onclick={onclose}>Done</Button>
    </div>
  </div>
{/if}

<style>
  .lines {
    display: grid;
    gap: 14px;
    max-width: 560px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
</style>
