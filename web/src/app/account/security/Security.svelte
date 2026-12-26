<script lang="ts">
  import { onMount, untrack } from "svelte";
  import type { PasskeyInfo } from "../../../protocol/PasskeyInfo";
  import type { SessionInfo } from "../../../protocol/SessionInfo";
  import Button from "../../../ui/Button.svelte";
  import Icon from "../../../ui/Icon.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import Row from "../../../ui/Row.svelte";
  import Switch from "../../../ui/Switch.svelte";
  import WayBack from "../../../ui/WayBack.svelte";
  import type { Data } from "../../data";
  import type { OpenVault } from "../../vault";
  import { accountChanged, orSignedOut } from "../account.svelte";
  import { type Account, allowReset, passkeys, removePassword, sessions, stopAuthenticator } from "../api";
  import { passkeysWork } from "../passkeys";
  import StartFresh from "../StartFresh.svelte";
  import { words } from "../words";
  import AddPasskey from "./AddPasskey.svelte";
  import ChangeCode from "./ChangeCode.svelte";
  import ChangeLock from "./ChangeLock.svelte";
  import ChangePassword from "./ChangePassword.svelte";
  import ChangeEmail from "./ChangeEmail.svelte";
  import Codes from "./Codes.svelte";
  import DeleteAccount from "./DeleteAccount.svelte";
  import Devices from "./Devices.svelte";
  import History from "./History.svelte";
  import { Names } from "./names.svelte";
  import OpenLocked from "./OpenLocked.svelte";
  import OwnCopy from "./OwnCopy.svelte";
  import Passkey from "./Passkey.svelte";
  import TakeAway from "./TakeAway.svelte";
  import { when } from "./when";

  type Props = { account: Account; data: Data; vault: OpenVault; back: string };
  let { account, data, vault, back }: Props = $props();

  const names = new Names(untrack(() => data));
  /** What is unfolded: one thing at a time, so that no half-filled form is left behind. */
  let open = $state<string>();
  let removing = $state(false);
  let keys = $state.raw<PasskeyInfo[]>([]);
  let places = $state.raw<SessionInfo[]>([]);
  let ready = $state(false);
  let problem = $state<string>();
  /** What a fresh start locked away, if any of it is still here. */
  let before = $state.raw<ReadonlySet<string>>(new Set());

  const opening = $derived(keys.filter(({ unlocks }) => unlocks).length);
  const untried = $derived(keys.filter(({ id, unlocks }) => !unlocks && !names.of(id)?.only_signs_in));
  const ways = $derived(Number(account.password) + opening + 1);
  const form = $derived({
    account,
    names,
    passkey: passkeysWork() && opening > 0,
    onclose: close,
  });

  function close() {
    open = undefined;
    removing = false;
    // Many changes sign out the other devices.
    void look();
  }

  const unfold = (what: string) => (yes: boolean) => {
    removing = false;
    if (yes) open = what;
    else if (open === what) open = undefined;
  };

  async function look() {
    try {
      await orSignedOut(async () => {
        await names.keepOnly(async () => {
          [keys, places] = await Promise.all([passkeys(), sessions()]);
          return [...keys, ...places].map(({ id }) => id);
        });
        // A change whose answer got lost shows up here.
        await accountChanged();
      });
      problem = undefined;
    } catch (error) {
      problem = words(error);
    }
    ready = true;
    await lookBefore();
  }

  async function lookBefore() {
    // It closed, and the page goes with it.
    before = await data.lockedAway().catch(() => before);
  }

  async function passwordOff() {
    await removePassword();
    await accountChanged().catch(() => {});
  }

  async function codesOff() {
    await stopAuthenticator();
    await accountChanged().catch(() => {});
  }

  async function switchReset() {
    await allowReset(!account.emailReset);
    await accountChanged().catch(() => {});
  }

  /** Someone who joined with a passkey has one that nobody named yet. */
  const which = (credential: string) =>
    names.byCredential(credential) ?? (keys.length === 1 ? keys[0]?.id : undefined);

  function line({ id, unlocks, created_at, last_used_at }: PasskeyInfo): string {
    if (!unlocks) {
      return names.of(id)?.only_signs_in
        ? "Signs you in, but does not open your stories"
        : "Not tried yet, so it does not count";
    }
    return last_used_at === null ? `Made ${when(created_at)}` : `Last used ${when(last_used_at)}`;
  }

  const numbers = ["No", "One", "Two", "Three", "Four", "Five", "Six"];
  const number = (count: number) => numbers[count] ?? String(count);

  onMount(() => {
    void look();
    // Other devices may have named themselves a moment ago.
    data.sync().then(lookBefore, () => {});
    return names.watch();
  });
</script>

<div class="security">
  <WayBack label="Settings" href={back} />
  <h1>Security</h1>
  {#if problem}<Notice look="problem">{problem}</Notice>{/if}

  {#if ready && !problem}
    <div class="sum">
      <span class="key" aria-hidden="true"><Icon name="key" size={22} /></span>
      <p>
        <b>{number(ways)} {ways === 1 ? "way opens" : "ways open"} your stories.</b>
        {#if untried.length === 1}
          One more has not been tried yet.
        {:else if untried.length > 1}
          {number(untried.length)} more have not been tried yet.
        {/if}
        Nobody can make you a new one if you lose them all.
      </p>
    </div>
  {/if}

  <div class="sides">
    <div>
      <section aria-labelledby="opens">
        <h2 id="opens">What opens your stories</h2>
        <Row
          icon="lock"
          title="Password"
          line={account.password ? "Signs you in and opens your stories" : "You have none"}
          bind:open={() => open === "password", unfold("password")}
        >
          {#if removing}
            <TakeAway
              {...form}
              about="Only your passkeys sign you in then, and codes from your phone are turned off. You are signed out on all your other devices. Keep more than one passkey, or a lost device leaves you with only your recovery code."
              button="Remove password"
              done="Your password is removed"
              work={passwordOff}
            />
          {:else}
            <ChangePassword {...form} {keys} />
            {#if account.password && opening > 0}
              <div class="more">
                <Button small icon="remove" onclick={() => (removing = true)}>
                  Go on without a password
                </Button>
              </div>
            {/if}
          {/if}
        </Row>
        {#each keys as one (one.id)}
          <Row
            icon="key"
            title={names.of(one.id)?.name || "Passkey"}
            line={line(one)}
            warn={untried.includes(one)}
            bind:open={() => open === one.id, unfold(one.id)}
          >
            <Passkey {...form} {one} onchange={look} />
          </Row>
        {/each}
        <Row
          icon="scroll"
          title="Recovery code"
          line="Opens your stories when nothing else does, after you have signed in"
          bind:open={() => open === "code", unfold("code")}
        >
          <p class="gap">
            It does not sign you in. If you forget your password, you need a link for a new one first, and
            then this code. Nobody can show you your code again, but you can get a new one. The old one
            then stops working.
          </p>
          <ChangeCode {...form} />
        </Row>
        {#if ready && !account.password && opening === 1}
          <div class="more">
            <Notice>
              You have one passkey and no password. Add a second passkey from another device, so that
              losing one doesn't lock you out.
            </Notice>
          </div>
        {/if}
        <div class="more">
          {#if open === "add"}
            <h3>Add a passkey</h3>
            <p class="mut gap">
              Your fingerprint, face or device PIN in place of your password. Nobody can guess a
              passkey, and it does not work on a fake page.
            </p>
            <AddPasskey {...form} onadded={look} />
          {:else if passkeysWork()}
            <Button icon="add" onclick={() => (open = "add")}>Add a passkey</Button>
          {:else}
            <p class="mut">This browser can't use passkeys here. A newer one may.</p>
          {/if}
        </div>
      </section>

      <section aria-labelledby="signing-in">
        <h2 id="signing-in">Signing in</h2>
        {#if account.password}
          <div class="codes">
            <Switch
              label="Ask for a code from my phone too"
              hint="From an authenticator app, after the password. Passkeys don't need it."
              bind:checked={
                () => (account.authenticator ? open !== "no codes" : open === "codes"),
                (on) => {
                  if (on === account.authenticator) close();
                  else open = on ? "codes" : "no codes";
                }
              }
            />
            {#if open === "codes"}
              <Codes {...form} />
            {:else if open === "no codes"}
              <TakeAway
                {...form}
                about="Your password alone signs you in again. Your backup codes stop working."
                button="Turn codes off"
                done="Codes are off"
                work={codesOff}
              />
            {:else if account.authenticator}
              <div class="more">
                <Button small onclick={() => (open = "codes")}>Use another app or new backup codes</Button>
              </div>
            {/if}
          </div>
        {/if}
        <Row
          icon="computer"
          title="Where you are signed in"
          line={ready ? (places.length === 1 ? "Only here" : `${places.length} places`) : ""}
          bind:open={() => open === "devices", unfold("devices")}
        >
          <Devices list={places} {names} onchange={look} />
        </Row>
        <Row
          icon="bell"
          title="What happened to your account"
          line="Resets, new addresses and other big changes of the last 90 days"
          bind:open={() => open === "news", unfold("news")}
        >
          <History />
        </Row>
      </section>
    </div>
    <div>
      <section aria-labelledby="cannot">
        <h2 id="cannot">If you cannot get in</h2>
        <Row
          icon="mail"
          title="Email"
          line="{account.email}, {account.emailConfirmed ? 'confirmed' : 'not confirmed yet'}"
          warn={!account.emailConfirmed}
          bind:open={() => open === "email", unfold("email")}
        >
          <ChangeEmail {...form} />
        </Row>
        <div class="codes">
          <Switch
            label="Let me set a new password with a link"
            hint={account.emailReset
              ? "The link comes by email, or whoever runs this server makes you one. It brings back your account. Your stories stay locked until your old password, a passkey or the recovery code opens them."
              : "Off. If you forget your password and have no passkey, nobody can let you back in, not even whoever runs this server."}
            bind:checked={
              () => account.emailReset !== (open === "reset"),
              (on) => (on === account.emailReset ? close() : (open = "reset"))
            }
          />
          {#if account.emailReset && !account.sendsEmail}
            <Notice title="This server cannot send email">
              If you forget your password, ask whoever runs it for a link. With a passkey you need nobody.
            </Notice>
          {:else if account.emailReset && !account.emailConfirmed}
            <Notice look="warning" title="Your address is not confirmed yet">
              Until you confirm it under “Email” above, no link comes by email. You would have to ask
              whoever runs this server for one.
            </Notice>
          {/if}
          {#if open === "reset"}
            <TakeAway
              {...form}
              about={account.emailReset
                ? "Nobody can take over your account with such a link then, neither from your mailbox nor by asking whoever runs this server, or try to guess your old password that way. But if you forget your password and have no passkey, nobody can let you back in either."
                : "Whoever can read your mail, or runs this server, can then choose a new password for you. It does not open your stories, but they can go on guessing your old one, which does."}
              button={account.emailReset ? "Turn links off" : "Turn links on"}
              look="main"
              done={account.emailReset ? "Links for a new password are off" : "Links for a new password are on"}
              work={switchReset}
            />
          {/if}
        </div>
      </section>

      <section aria-labelledby="copy">
        <h2 id="copy">Your own copy</h2>
        <Row
          icon="box"
          title="Save everything to a file"
          line="Or bring one back"
          bind:open={() => open === "copy", unfold("copy")}
        >
          <OwnCopy {account} passkey={form.passkey} {data} {vault} onclose={close} />
        </Row>
      </section>

      <section aria-labelledby="seldom">
        <h2 id="seldom">Seldom needed</h2>
        <Row
          icon="lock"
          title="Change your lock"
          line="If somebody may know your password or recovery code"
          bind:open={() => open === "lock", unfold("lock")}
        >
          <ChangeLock {...form} {data} {vault} {keys} {which} />
        </Row>
        {#if before.size > 0}
          <Row
            icon="key"
            title="Open what is locked"
            line="Your stories from before you started fresh"
            bind:open={() => open === "before", unfold("before")}
          >
            <OpenLocked {account} passkey={form.passkey} {data} vaults={before} onclose={close} />
          </Row>
        {/if}
        <Row
          icon="warning"
          title="Start fresh"
          line="If you lost every way in"
          bind:open={() => open === "fresh", unfold("fresh")}
        >
          <StartFresh {account} {keys} {which} {ways} />
        </Row>
        <Row
          icon="leave"
          title="Delete my account"
          line="Everything goes, for good"
          bind:open={() => open === "delete", unfold("delete")}
        >
          <DeleteAccount
            {account}
            passkey={form.passkey}
            {data}
            oncopy={() => (open = "copy")}
            onclose={close}
          />
        </Row>
      </section>
    </div>
  </div>
</div>

<style>
  .security {
    max-width: 1060px;
  }
  .sum {
    display: flex;
    gap: 14px;
    max-width: 720px;
    margin-top: 16px;
    padding: 14px 18px;
    border-radius: var(--r-big);
    background: var(--panel);
    line-height: 1.45;
  }
  .key {
    display: grid;
    flex: none;
    align-content: start;
    color: var(--acc);
  }
  .sides {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
    gap: 0 48px;
  }
  .sides > div {
    min-width: 0;
    max-width: 720px;
  }
  /* What is there every day on one side, what is seldom needed on the other. */
  @media (min-width: 1160px) {
    .sides {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
  }
  section {
    padding-top: 28px;
  }
  h2 {
    margin-bottom: 4px;
  }
  .more {
    margin-top: 16px;
  }
  .gap {
    margin-bottom: 14px;
  }
  .mut {
    color: var(--mut);
  }
  .codes {
    padding: 14px 4px;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .security :global(form) {
    display: grid;
    gap: 14px;
    max-width: 460px;
  }
  .codes :global(.notice) {
    margin-top: 14px;
  }
  .security :global(form + form),
  .codes :global(form) {
    margin-top: 18px;
  }
  .security :global(form .actions) {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
</style>
