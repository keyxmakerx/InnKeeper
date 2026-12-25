<script lang="ts">
  import { untrack } from "svelte";
  import Button from "../../../ui/Button.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import TextField from "../../../ui/TextField.svelte";
  import type { Data } from "../../data";
  import { deleteAccount, here, orSignedOut } from "../account.svelte";
  import type { Account } from "../api";
  import { Sending } from "../form.svelte";
  import { proving, Who } from "./proof.svelte";
  import WhoFields from "./WhoFields.svelte";
  import { proofWords } from "./words";

  type Props = {
    account: Account;
    passkey: boolean;
    /** Only to delete what this browser keeps of their stories. */
    data: Pick<Data, "forget">;
    /** Goes to where they can save everything to a file, if they can get there. */
    oncopy?: () => void;
    onclose: () => void;
  };

  let { account, passkey, data, oncopy, onclose }: Props = $props();

  const WORDS = "delete my account";
  let step = $state<"what" | "who">("what");
  let sure = $state("");
  const who = new Who(untrack(() => account));
  const sending = new Sending(() => ({
    ...proofWords(who, account.authenticator),
    conflict:
      "The password was reset with a link or the account was started fresh less than 30 days ago. Until then nobody can delete it here, in case that was not you. Whoever runs this server can remove it sooner.",
  }));

  const go = () =>
    orSignedOut(async () => {
      // It takes this page away, and what was passed to it.
      const store = data;
      try {
        await proving(account, who, () => deleteAccount(account));
      } finally {
        who.clear();
      }
      if (here.place.at !== "out") return;
      history.replaceState(null, "", "/");
      await store.forget();
    });
</script>

{#if step === "what"}
  <div class="lines">
    <p>
      Everything goes: your stories, characters, pictures and settings, and what you published. Nobody
      can bring it back.
    </p>
    <p>
      Copies that other people made of something you published or shared stay with them. A report about
      something of yours stays too, without your name. A backup of the server can still hold your
      stories, locked, until that backup is deleted.
    </p>
    <p>
      Stories that you opened to others end. They can read them and keep a copy for 30 days. What you wrote
      in the stories of others stays there under your persona’s name. To delete it, leave those stories first.
    </p>
    <div class="row">
      <Button look="danger" onclick={() => (step = "who")}>Delete my account</Button>
      {#if oncopy}<Button onclick={oncopy}>Save everything to a file first</Button>{/if}
    </div>
  </div>
{:else}
  <form onsubmit={(event) => sending.run(event, go)}>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    <WhoFields {account} {who} {passkey} />
    <TextField label="Type {WORDS} to go on" autocomplete="off" required bind:value={sure} />
    <div class="actions">
      <Button
        look="danger"
        type="submit"
        busy={sending.busy}
        disabled={sure.trim().toLowerCase() !== WORDS}
      >
        {sending.busy ? "Deleting…" : "Delete it for good"}
      </Button>
      <Button disabled={sending.busy} onclick={onclose}>Keep my account</Button>
    </div>
  </form>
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
