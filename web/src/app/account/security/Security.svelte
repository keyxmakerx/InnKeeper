<script lang="ts">
  import { onMount, untrack } from "svelte";
  import type { PasskeyInfo } from "../../../protocol/PasskeyInfo";
  import type { SessionInfo } from "../../../protocol/SessionInfo";
  import Button from "../../../ui/Button.svelte";
  import Icon from "../../../ui/Icon.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import Row from "../../../ui/Row.svelte";
  import Switch from "../../../ui/Switch.svelte";
  import type { Data } from "../../data";
  import { accountChanged, orSignedOut } from "../account.svelte";
  import { type Account, passkeys, removePassword, sessions, stopAuthenticator } from "../api";
  import { passkeysWork } from "../passkeys";
  import { words } from "../words";
  import AddPasskey from "./AddPasskey.svelte";
  import ChangeCode from "./ChangeCode.svelte";
  import ChangePassword from "./ChangePassword.svelte";
  import Codes from "./Codes.svelte";
  import Devices from "./Devices.svelte";
  import { Names } from "./names.svelte";
  import Passkey from "./Passkey.svelte";
  import TakeAway from "./TakeAway.svelte";
  import { when } from "./when";

  let { account, data, back }: { account: Account; data: Data; back: string } = $props();

  const names = new Names(untrack(() => data));
  /** What is unfolded: one thing at a time, so that no half-filled form is left behind. */
  let open = $state<string>();
  let removing = $state(false);
  let keys = $state.raw<PasskeyInfo[]>([]);
  let places = $state.raw<SessionInfo[]>([]);
  let ready = $state(false);
  let problem = $state<string>();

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
        [keys, places] = await Promise.all([passkeys(), sessions()]);
        // A change whose answer got lost shows up here.
        await accountChanged();
        void names.keepOnly([...keys, ...places].map(({ id }) => id)).catch(() => {});
      });
      problem = undefined;
    } catch (error) {
      problem = words(error);
    }
    ready = true;
  }

  async function passwordOff() {
    await removePassword();
    await accountChanged().catch(() => {});
  }

  async function codesOff() {
    await stopAuthenticator();
    await accountChanged().catch(() => {});
  }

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
    data.sync().catch(() => {});
    return names.watch();
  });
</script>

<div class="security">
  <a class="back" href={back}><Icon name="back" size={18} />Settings</a>
  <h1>Security</h1>
  {#if problem}<Notice look="problem">{problem}</Notice>{/if}

  {#if ready && !problem}
    <div class="sum">
      <span class="arch" aria-hidden="true"><Icon name="key" size={34} /></span>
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
      line="For when you lose every other way"
      bind:open={() => open === "code", unfold("code")}
    >
      <p class="gap">
        Nobody can show you your code again, but you can get a new one. The old one then stops
        working.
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
  </section>
</div>

<style>
  .security {
    max-width: 700px;
  }
  .back {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    color: var(--ink);
    font-weight: 600;
    text-decoration: none;
  }
  .sum {
    display: flex;
    align-items: center;
    gap: 18px;
    margin-top: 18px;
    padding: 16px 20px;
    border-radius: 8px;
    background: var(--panel);
    font-size: 17px;
  }
  .arch {
    display: grid;
    flex: none;
    place-items: center;
    width: 64px;
    height: 76px;
    border-radius: 40px 40px 4px 4px;
    background: var(--brass);
    color: var(--onbrass);
  }
  section {
    padding-top: 34px;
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
  }
  .security :global(form) {
    display: grid;
    gap: 14px;
    max-width: 460px;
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
  @media (max-width: 640px) {
    .sum {
      align-items: flex-start;
      padding: 14px;
      font-size: 16px;
    }
  }
</style>
