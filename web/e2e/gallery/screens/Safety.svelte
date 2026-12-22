<script lang="ts">
  import Button from "../../../src/ui/Button.svelte";
  import Dialog from "../../../src/ui/Dialog.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import Notice from "../../../src/ui/Notice.svelte";
  import Row from "../../../src/ui/Row.svelte";
  import Switch from "../../../src/ui/Switch.svelte";
  import TextField from "../../../src/ui/TextField.svelte";
  import { toast } from "../../../src/ui/toasts.svelte.ts";

  let code = $state(false);
  let setting = $state(false);
  let digits = $state("");
  let reset = $state(true);
  let fresh = $state(false);
  let sure = $state("");
  let tried = $state(false);
  let devices = $state([
    { id: "a", name: "Firefox on Linux", line: "This one. Signed in now", here: true },
    { id: "b", name: "Safari on an iPhone", line: "Yesterday. Stays open for 30 days", here: false },
    { id: "c", name: "Chrome on Windows", line: "9 December", here: false },
  ]);
  // A made-up pattern: nothing to scan here.
  const dots = Array.from({ length: 21 * 21 }, (_, at) => (at * at * 7 + at * 13) % 11 < 5);
</script>

<div class="page">
  <a class="back" href="#list"><Icon name="back" size={18} />Settings</a>
  <h1>Security</h1>

  <div class="sum">
    <span class="arch" aria-hidden="true"><Icon name="key" size={34} /></span>
    <p><b>{tried ? "Four" : "Three"} ways open your stories.</b> {tried ? "" : "One more has not been tried yet. "}Nobody else has one, and nobody can make you a new one if you lose them all.</p>
  </div>

  <section>
    <h2>What opens your stories</h2>
    <Row icon="lock" title="Password" line="Changed 3 weeks ago">
      <div class="form"><TextField label="Password now" type="password" autocomplete="current-password" /><TextField label="New password" type="password" autocomplete="new-password" hint="14 or more characters. A few words in a row are fine." /><div><Button look="main" onclick={() => toast("Password changed")}>Change password</Button></div>
      <p class="mut">An old backup of this server still opens with the old password. If somebody else knows it, change your lock below as well.</p></div>
    </Row>
    <Row icon="key" title="Passkey on your phone" line="Used yesterday">
      <div class="form"><TextField label="Name" value="Passkey on your phone" /><div><Button icon="remove">Remove this passkey</Button></div></div>
    </Row>
    <Row icon="key" title="Passkey on this computer" line={tried ? "Tried just now" : "Not tried yet, so it does not count"} warn={!tried}>
      <div class="form"><p>Use it once, to be sure that it opens your stories and does not only sign you in.</p><div class="row"><Button look="main" onclick={() => { tried = true; toast("It works"); }}>Try it</Button><Button icon="remove">Remove</Button></div></div>
    </Row>
    <Row icon="scroll" title="Recovery code" line="Made on 2 December">
      <div class="form"><p>The way in when everything else is lost. We cannot show it again, only make a new one. The old one then stops working.</p><div><Button>Make a new code</Button></div></div>
    </Row>
    <div class="add"><Button icon="add" onclick={() => toast("Your browser asks for a finger, a face or a PIN")}>Add a passkey</Button></div>
  </section>

  <section>
    <h2>Signing in</h2>
    <div class="line"><Switch label="Ask for a code from my phone too" hint="From an authenticator app, after the password. Passkeys do not need it." bind:checked={code} onchange={() => (setting = code)} /></div>
    <Row icon="computer" title="Where you are signed in" line="{devices.length} {devices.length === 1 ? 'place' : 'places'}">
      <ul class="devices">
        {#each devices as one (one.id)}
          <li><span><b>{one.name}</b><small>{one.line}</small></span>{#if !one.here}<Button small onclick={() => { devices = devices.filter((other) => other !== one); toast(`Signed out: ${one.name}`); }}>Sign out</Button>{/if}</li>
        {/each}
      </ul>
      {#if devices.length > 1}<Button onclick={() => (devices = devices.slice(0, 1))}>Sign out everywhere else</Button>{/if}
    </Row>
  </section>

  <section>
    <h2>If you cannot get in</h2>
    <Row icon="mail" title="Email" line="visitor@example.com, confirmed"><div class="form"><TextField label="New address" type="email" /><div><Button>Send a link to confirm it</Button></div></div></Row>
    <div class="line"><Switch label="Let me reset my password by email" hint={reset ? "This brings back your account. Your stories stay locked until your old password, a passkey or the recovery code opens them." : "Off. If you forget your password and lose your passkeys, nobody can let you back in."} bind:checked={reset} /></div>
  </section>

  <section>
    <h2>Your own copy</h2>
    <Row icon="box" title="Save everything to a file" line="Last saved 6 days ago">
      <div class="form"><p>All your stories, characters and pictures in one locked file. It opens with the same password or recovery code as today, also on another server.</p><div class="row"><Button look="main">Save a copy</Button><Button>Bring one back</Button></div></div>
    </Row>
  </section>

  <section>
    <h2>Seldom needed</h2>
    <Row icon="shield" title="Change your lock" line="If somebody may know your password or recovery code">
      <div class="form"><p>Everything you write from then on needs a new key. An old password, an old recovery code or an old copy of this server opens none of it.</p><div><Button>Change my lock</Button></div></div>
    </Row>
    <Row icon="warning" title="Start fresh" line="If you lost every way in">
      <div class="form"><p>You begin again with an empty InnKeeper. What you have now stays, locked, in case you find a way in after all.</p><div><Button look="danger" onclick={() => (fresh = true)}>Start fresh</Button></div></div>
    </Row>
  </section>
</div>

<Dialog bind:open={setting} title="Codes from your phone" onclose={() => { if (digits.length < 6) code = false; }}>
  <div class="codes">
    <div class="qr" aria-hidden="true">{#each dots as on, at (at)}<i class={{ on }}></i>{/each}</div>
    <div class="form"><p><b>1.</b> Scan this with an authenticator app. On this phone already? <button type="button" class="linky">Open the app</button></p><TextField label="2. Type the 6 digits it shows" bind:value={digits} inputmode="numeric" maxlength={6} autocomplete="one-time-code" /></div>
  </div>
  {#snippet actions()}<Button onclick={() => (setting = false)}>Cancel</Button><Button look="main" disabled={digits.length < 6} onclick={() => { setting = false; toast("From now on you are asked for a code"); }}>Switch it on</Button>{/snippet}
</Dialog>
<Dialog bind:open={fresh} title="Start fresh?">
  <p>All 214 stories are locked away until you find your old password, a passkey or the recovery code. Nobody else can open them for you.</p>
  <div class="gap"><TextField label="Type start fresh to go on" bind:value={sure} autocomplete="off" /></div>
  <Notice>You still have three ways in. Most people never need this.</Notice>
  {#snippet actions()}<Button onclick={() => (fresh = false)}>Keep my stories</Button><Button look="danger" disabled={sure.trim().toLowerCase() !== "start fresh"} onclick={() => (fresh = false)}>Start fresh</Button>{/snippet}
</Dialog>

<style>
  .page { max-width: 700px; }
  .back { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; color: var(--ink); font-weight: 600; text-decoration: none; }
  .sum { display: flex; align-items: center; gap: 18px; margin-top: 18px; padding: 16px 20px; border-radius: 8px; background: var(--panel); font-size: 17px; }
  .arch { display: grid; flex: none; place-items: center; width: 64px; height: 76px; border-radius: 40px 40px 4px 4px; background: var(--brass); color: var(--onbrass); }
  section { padding-top: 34px; }
  h2 { margin-bottom: 4px; }
  .form { display: grid; gap: 14px; max-width: 460px; }
  .row { display: flex; flex-wrap: wrap; gap: 10px; }
  .add { margin-top: 16px; }
  .line { padding: 14px 4px; border-bottom: 1px solid var(--line); }
  .mut { color: var(--mut); font-size: 14px; }
  .devices { margin-bottom: 14px; }
  .devices li { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 58px; }
  small { display: block; color: var(--mut); font-size: 14px; }
  .codes { display: grid; grid-template-columns: 168px minmax(0, 1fr); gap: 22px; align-items: center; }
  .qr { display: grid; grid-template-columns: repeat(21, 1fr); width: 168px; height: 168px; padding: 10px; border-radius: 6px; background: #fff; }
  .qr .on { background: #111; }
  .linky { color: var(--acc); font-weight: 600; text-decoration: underline; }
  .gap { margin: 16px 0; }
  @media (max-width: 640px) { .codes { grid-template-columns: minmax(0, 1fr); justify-items: center; } .sum { align-items: flex-start; font-size: 16px; padding: 14px; } }
</style>
