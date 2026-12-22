<script lang="ts">
  import { onDestroy, onMount, untrack } from "svelte";
  import type { PasskeyInfo } from "../../../protocol/PasskeyInfo";
  import Button from "../../../ui/Button.svelte";
  import Icon from "../../../ui/Icon.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import Switch from "../../../ui/Switch.svelte";
  import type { SavedService } from "../../ai/mine.svelte";
  import { type Data, NotReady } from "../../data";
  import { togetherApi } from "../../together/api";
  import { dropUnlocker, newPassword, type OpenVault, type Unlocker } from "../../vault";
  import {
    accountChanged,
    type NewLock,
    newLock,
    NotTheSame,
    orSignedOut,
    UnsureLock,
  } from "../account.svelte";
  import { ApiFailure, confirmPasskey, startPasskeyConfirm } from "../api";
  import CodeCard from "../CodeCard.svelte";
  import { Sending } from "../form.svelte";
  import NewPassword from "../NewPassword.svelte";
  import { usePasskey } from "../passkeys";
  import type { FormProps } from "./form";
  import { giveUpPlaces, type Places, placesOf } from "./places";
  import { dropProof, keyFrom, type Proof, prove, proving, Who } from "./proof.svelte";
  import WhoFields from "./WhoFields.svelte";
  import { proofWords } from "./words";
  import { words } from "../words";

  type Props = FormProps & {
    data: Data;
    vault: OpenVault;
    keys: readonly PasskeyInfo[];
    /** The server's id of the passkey that the browser calls so. */
    which: (credential: string) => string | undefined;
  };

  let { account, names, passkey, onclose, data, vault, keys, which }: Props = $props();

  /** A passkey that was used here. */
  interface Used {
    credential: string;
    unlocker: Unlocker;
  }

  interface Service {
    id: string;
    name: string;
    address: string;
  }

  let step = $state<"why" | "who" | "passkeys" | "code">("why");
  /** Missing until the newest state is here. Without it, nobody could say what is theirs. */
  let seen = $state.raw<{ services: Service[]; print: string; email: string; codes: boolean; places: Places }>();
  let unread = $state<string>();
  let known = $state(false);
  /** Takes along what they wrote in the stories of others. */
  let erase = $state(false);
  let next = $state("");
  let used = $state.raw<Used[]>([]);
  let lock = $state.raw<NewLock>();
  let saved = $state(false);
  let askAgain = $state(false);
  let unsure = $state(false);
  /** Something was changed while they were at it. */
  let changed = $state(false);
  let key = "";
  const others = untrack(() => togetherApi(vault));
  const who = new Who(untrack(() => account));
  const sending = new Sending(() => ({
    ...proofWords(who, account.authenticator),
    too_large: "The lock on your stories was changed too often this month. Try again later.",
  }));

  const done = $derived(new Set(used.map(({ credential }) => which(credential))));
  const places = $derived(seen?.places);
  const left = $derived(used.length >= keys.length ? 0 : keys.length - used.length);

  async function look() {
    unread = undefined;
    seen = undefined;
    known = false;
    try {
      await data.sync();
      await orSignedOut(accountChanged);
      const print = await data.servicesNow();
      const saved = await data.list<SavedService>("provider");
      const services = saved.flatMap((item) => {
        const content = item.state === "open" ? item.content : item.last;
        return content ? [{ id: item.id, name: content.name, address: content.base_url }] : [];
      });
      const places = await placesOf(others, data);
      seen = { services, print, email: account.email, codes: account.authenticator, places };
    } catch (error) {
      unread = words(error);
    }
  }

  onMount(look);

  /** Remembers a passkey that has just been used. */
  async function take(proof: Proof): Promise<void> {
    key = await keyFrom(account, proof);
    const { credential, unlocker } = proof;
    if (credential === undefined || !unlocker) return dropProof(proof);
    if (used.some((one) => one.credential === credential)) return dropProof(proof);
    used = [...used, { credential, unlocker }];
  }

  const prepare = () =>
    orSignedOut(async () => {
      const proof = await prove(account, who);
      who.clear();
      try {
        await take(proof);
      } catch (error) {
        dropProof(proof);
        throw error;
      }
      if (left > 0) step = "passkeys";
      else await makeCode();
    });

  const another = () =>
    orSignedOut(async () => {
      const { id, proof, unlocker } = await usePasskey(await startPasskeyConfirm());
      const full: Proof = { copies: [], unlocker, credential: id };
      try {
        full.copies = await confirmPasskey(proof);
        await take(full);
      } catch (error) {
        dropProof(full);
        throw error;
      }
    });

  async function makeCode() {
    const password = account.password ? await newPassword(next, [account.email]) : undefined;
    if (!seen) throw new Error("Nothing was looked at");
    const checked = { email: seen.email, authenticator: seen.codes, services: seen.print };
    lock = await newLock(account, data, key, { password, passkeys: used }, checked, () => giveUpPlaces(others, data, erase));
    key = "";
    step = "code";
  }

  async function begin() {
    unsure = false;
    try {
      if (askAgain) await orSignedOut(() => proving(account, who, async () => {}));
      askAgain = false;
      await lock?.begin();
    } catch (error) {
      if (error instanceof ApiFailure && error.code === "confirm_needed") askAgain = true;
      unsure = error instanceof UnsureLock;
      if (unsure) return;
      if (error instanceof NotTheSame || (error instanceof NotReady && error.reason === "services")) {
        startOver();
        return;
      }
      throw error;
    } finally {
      who.clear();
    }
  }

  /** What they said is theirs is not what is there now. */
  function startOver() {
    forget();
    changed = true;
    saved = false;
    step = "why";
    void look();
  }

  function forget() {
    if (lock) lock.drop();
    else for (const { unlocker } of used) dropUnlocker(unlocker);
    lock = undefined;
    used = [];
  }

  const work = $derived({ why: prepare, who: prepare, passkeys: makeCode, code: begin }[step]);

  onDestroy(forget);
</script>

{#snippet named(stories: Places["joined"])}
  {#each stories as { name, host }, n (n)}
    {n === 0 ? "" : n === stories.length - 1 ? " and " : ", "}<b>{name || "a story"}</b>{host && ` with ${host}`}
  {/each}
{/snippet}

{#if step === "why"}
  <div class="lines">
    <p>
      Everything you write from then on needs a new key. An old password, an old recovery code or an
      old copy of this server opens none of it.
    </p>
    <p>
      Whoever got in before may have read or copied what was there. Nothing can take that back. All
      your other devices are signed out.
    </p>
    {#if changed}
      <Notice look="warning" title="Something here has just changed">
        Your lock is still the old one. Look at this list once more. If you did not change anything
        yourself, somebody else is in your account right now.
      </Notice>
    {/if}
    {#if unread}
      <Notice look="problem">{unread}</Notice>
      <div><Button onclick={look}>Try again</Button></div>
    {:else if !seen}
      <p role="status">Looking at your account…</p>
    {:else}
      <p>First make sure that all of this is yours. Somebody who was in your account could have changed it.</p>
      <dl>
        <dt>Email</dt>
        <dd>{seen.email}</dd>
        <dt>Codes from your phone</dt>
        <dd>{seen.codes ? "On" : "Off"}</dd>
        {#if seen.services.length > 0}
          <dt>AI services that read your stories</dt>
          {#each seen.services as { id, name, address } (id)}<dd><b>{name}</b> {address}</dd>{/each}
        {/if}
      </dl>
      {#if keys.length > 0}
        <p>
          You use each of your passkeys once on the way. <b>Any that you do not use is removed</b>,
          because it could be somebody else's.
        </p>
      {/if}
      <Switch
        look="box"
        label="This is all mine"
        hint="If something is not, change it first: the email and the codes above on this page, AI services in the settings."
        bind:checked={known}
      />
      {#if places && (places.hosted.length > 0 || places.joined.length > 0 || places.wrote)}
        {const { hosted, joined, wrote } = $derived(places)}
        <Notice title="Your stories with other people">
          <div class="lines">
            {#if hosted.length > 0}
              <p>
                {@render named(hosted.map((name) => ({ name, host: "" })))}
                {hosted.length === 1 ? "ends" : "end"} for the others. They can read it and keep a copy for 30
                days. You keep yours, and can open it to them again with new links.
              </p>
            {/if}
            {#if joined.length > 0}
              <p>
                You leave {@render named(joined)}. You come back only by a new link. If you want a copy, keep
                one before you change your lock.
              </p>
            {/if}
            {#if wrote}
              <p>
                What you wrote in the stories of others stays there. After the change you can no longer
                delete it yourself. Copies, and what the AI remembered, keep it either way.
              </p>
              <Switch look="box" label="Delete what I wrote in the stories of others" bind:checked={erase} />
            {/if}
          </div>
        </Notice>
      {/if}
      <div><Button look="main" disabled={!known} onclick={() => (step = "who")}>Change my lock</Button></div>
    {/if}
  </div>
{:else}
  <form onsubmit={(event) => sending.run(event, work)}>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    {#if step === "who"}
      <WhoFields {account} {who} {passkey} />
      {#if account.password}
        <NewPassword label="New password" personal={[account.email]} bind:value={next} />
      {/if}
      <div class="actions">
        <Button look="main" type="submit" busy={sending.busy}>Next</Button>
        <Button disabled={sending.busy} onclick={onclose}>Cancel</Button>
      </div>
    {:else if step === "passkeys"}
      <p>
        Use each of your passkeys once, so that it opens the new lock too. One that you leave out
        is removed. If it is on another device, you can add it again there later.
      </p>
      <ul>
        {#each keys as { id } (id)}
          <li>
            <b>{names.of(id)?.name || "Passkey"}</b>
            <span>{#if done.has(id)}<Icon name="done" size={16} /> Used{:else}Not used yet{/if}</span>
          </li>
        {/each}
      </ul>
      <div class="actions">
        {#if left > 0}
          <Button
            icon="key"
            busy={sending.busy}
            onclick={(event: Event) => sending.run(event, another)}
          >
            Use a passkey
          </Button>
        {/if}
        <Button
          look="main"
          type="submit"
          busy={sending.busy}
          disabled={!account.password && used.length === 0}
        >
          {left > 0 ? "Go on and remove the others" : "Next"}
        </Button>
        <Button disabled={sending.busy} onclick={onclose}>Cancel</Button>
      </div>
    {:else if lock}
      {#if unsure}
        <Notice look="warning" title="Your lock may already be changed">
          The server did not answer. Keep both recovery codes{account.password
            ? " and both passwords"
            : ""} until this has worked. Press the button again to find out.
        </Notice>
      {/if}
      <p>This is your new recovery code. The old one stops working when you go on.</p>
      <CodeCard code={lock.code} />
      <Switch
        look="box"
        label="I have saved this code"
        hint="It is not shown again."
        required
        bind:checked={saved}
      />
      {#if askAgain}<WhoFields {account} {who} {passkey} />{/if}
      <div class="actions">
        <Button look="main" type="submit" busy={sending.busy}>
          {sending.busy ? "Changing…" : "Change my lock"}
        </Button>
        {#if !unsure}<Button disabled={sending.busy} onclick={onclose}>Cancel</Button>{/if}
      </div>
    {/if}
  </form>
{/if}

<style>
  .lines {
    display: grid;
    gap: 14px;
  }
  dl {
    margin: 0;
  }
  dt {
    color: var(--mut);
    font-size: 15px;
  }
  dd {
    margin: 0 0 10px;
    overflow-wrap: anywhere;
  }
  ul {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li span {
    color: var(--mut);
    overflow-wrap: anywhere;
  }
</style>
