<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import Button from "../../../ui/Button.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import Switch from "../../../ui/Switch.svelte";
  import TextField from "../../../ui/TextField.svelte";
  import { toast } from "../../../ui/toasts.svelte.ts";
  import type { SavedService } from "../../ai/mine.svelte";
  import { type Data, type FoundBefore, NotReady } from "../../data";
  import {
    dropUnlocker,
    oldPasswordUnlocker,
    recoveryUnlocker,
    type Unlocker,
    VaultError,
    type WrappedCopy,
  } from "../../vault";
  import { orSignedOut } from "../account.svelte";
  import type { Account } from "../api";
  import { Sending } from "../form.svelte";
  import { keyBefore, proving, Who } from "./proof.svelte";
  import WhoFields from "./WhoFields.svelte";
  import { proofWords } from "./words";

  type Props = {
    account: Account;
    passkey: boolean;
    data: Data;
    /** The vaults that something here is still locked in. */
    vaults: ReadonlySet<string>;
    onclose: () => void;
  };

  /** Opens again what a fresh start locked away, with a way in from before it. */
  let { account, passkey, data, vaults, onclose }: Props = $props();

  let step = $state<"who" | "old" | "nothing" | "found">("who");
  let by = $state<"code" | "password">("code");
  let old = $state("");
  let copies = $state.raw<WrappedCopy[]>([]);
  let opened = $state.raw<{ vault: string; key: string; found: FoundBefore }>();
  let mine = $state(false);
  /** A service was changed while they were looking at it. */
  let changed = $state(false);
  const who = new Who(untrack(() => account));
  const sending = new Sending(() => ({
    ...(step === "who" ? proofWords(who, account.authenticator) : {}),
    ...(step === "old" && {
      wrong_unlock:
        by === "code"
          ? "This code does not open what is locked. Is it from before you started fresh?"
          : "That is not the password from then.",
    }),
  }));

  const passwords = $derived(copies.filter(({ kind }) => kind === "password"));
  const services = $derived(
    (opened?.found.services ?? []).flatMap(({ id, seal, content }) => {
      const { name, base_url } = (content ?? {}) as Partial<SavedService>;
      // Not a service at all. It stays locked.
      if (typeof name !== "string" || typeof base_url !== "string") return [];
      return [{ id, seal, name, address: base_url }];
    }),
  );

  /** Whether it opened something. */
  async function tryWith(unlocker: Unlocker): Promise<boolean> {
    const got = await keyBefore(copies, unlocker);
    if (!got) return false;
    opened = { ...got, found: await data.lookBefore(got.vault, got.key) };
    step = "found";
    return true;
  }

  const prove = () =>
    orSignedOut(async () => {
      try {
        await proving(account, who, async (proof) => {
          copies = proof.copies.filter(({ vault }) => vaults.has(vault));
          // A passkey from before may have done it already.
          if (proof.unlocker?.kind === "passkey" && (await tryWith(proof.unlocker))) return;
          step = copies.length > 0 ? "old" : "nothing";
        });
      } finally {
        who.clear();
      }
    });

  async function open() {
    const make = async () =>
      by === "code"
        ? [await recoveryUnlocker(old)]
        : Promise.all(passwords.map(({ blob }) => oldPasswordUnlocker(old, blob)));
    const unlockers = await make();
    try {
      for (const unlocker of unlockers) {
        if (await tryWith(unlocker)) {
          old = "";
          return;
        }
      }
      throw new VaultError("wrong_unlock");
    } finally {
      unlockers.forEach(dropUnlocker);
    }
  }

  async function bringBack() {
    if (!opened) return;
    const { vault, key } = opened;
    changed = false;
    try {
      await data.bringBack(vault, key, mine ? services.map(({ id, seal }) => ({ id, seal })) : []);
    } catch (error) {
      if (!(error instanceof NotReady) || error.reason !== "services") throw error;
      mine = false;
      opened = { vault, key, found: await data.lookBefore(vault, key) };
      changed = true;
      return;
    }
    opened = undefined;
    toast("Your old stories are back");
    onclose();
  }

  const many = (count: number, one: string, more: string) =>
    count === 0 ? [] : [`${count} ${count === 1 ? one : more}`];
  const what = $derived.by(() => {
    const counts: FoundBefore["counts"] = opened?.found.counts ?? {};
    const parts = [
      ...many(counts.chat ?? 0, "story", "stories"),
      ...many(counts.character ?? 0, "character", "characters"),
      ...many(counts.lorebook ?? 0, "lorebook", "lorebooks"),
    ];
    return parts.length > 0 ? parts.join(", ") : "What you had, though no stories or characters";
  });

  const work = $derived({ who: prove, old: open, nothing: async () => {}, found: bringBack }[step]);

  onDestroy(() => (opened = undefined));
</script>

{#if step === "nothing"}
  <div class="lines">
    <p>
      The server has nothing left that a code, password or passkey from then could open. A copy of a
      changed lock is kept for 30 days only.
    </p>
    <div><Button onclick={onclose}>Close</Button></div>
  </div>
{:else}
  <form onsubmit={(event) => sending.run(event, work)}>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    {#if step === "who"}
      <p>
        What you had before you started fresh is still here, locked. A recovery code, password or
        passkey from then opens it. First show that it is you.
      </p>
      <WhoFields {account} {who} {passkey} />
    {:else if step === "old"}
      {#if by === "code"}
        <TextField
          label="Your recovery code from then"
          hint="Capital letters and dashes don't matter."
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          required
          bind:value={old}
        />
      {:else}
        <!-- Or a password manager would save the old one as the new one. -->
        <TextField
          label="Your password from then"
          type="password"
          autocomplete="new-password"
          required
          bind:value={old}
        />
      {/if}
      {#if passwords.length > 0}
        <div>
          <Button
            small
            onclick={() => {
              old = "";
              by = by === "code" ? "password" : "code";
            }}
          >
            {by === "code" ? "Use the password from then" : "Use the recovery code from then"}
          </Button>
        </div>
      {/if}
    {:else}
      <p><b>It opens.</b> {what}.</p>
      <p>
        Somebody who had this {by} too may have added things of their own. If you changed your lock
        before you started fresh, use the recovery code from after that.
      </p>
      {#if changed}
        <Notice look="warning" title="One of these services has just changed">
          If that was not you, somebody else is in your account right now. Look at the list once more.
        </Notice>
      {/if}
      {#if services.length > 0}
        <div>
          <p>These AI services were there too:</p>
          <ul>
            {#each services as { id, name, address } (id)}<li><b>{name}</b> {address}</li>{/each}
          </ul>
        </div>
        <Switch
          look="box"
          label="These are all mine, take them along"
          hint="Without this they stay locked, and you can add yours again by hand."
          bind:checked={mine}
        />
      {/if}
    {/if}
    <div class="actions">
      <Button look="main" type="submit" busy={sending.busy}>
        {#if step === "found"}
          {sending.busy ? "Bringing it back…" : "Bring it back"}
        {:else}
          {step === "old" ? "Open" : "Next"}
        {/if}
      </Button>
      <Button disabled={sending.busy} onclick={onclose}>Cancel</Button>
    </div>
  </form>
{/if}

<style>
  .lines {
    display: grid;
    gap: 14px;
  }
  ul {
    margin: 6px 0 0;
    padding-left: 20px;
  }
  li {
    overflow-wrap: anywhere;
  }
</style>
