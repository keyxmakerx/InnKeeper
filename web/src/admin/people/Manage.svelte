<script lang="ts">
  import type { Allowance } from "../../protocol/Allowance";
  import type { StopFrom } from "../../protocol/StopFrom";
  import type { UserInfo } from "../../protocol/UserInfo";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { day, inADay, words } from "../words";

  const STOPPED: Record<StopFrom, { yes: string; no: string }> = {
    sharing: { yes: "cannot send private links now.", no: "can send private links again." },
    publishing: { yes: "cannot publish now.", no: "can publish again." },
  };

  type Props = {
    /** Whose account is open. */
    user?: UserInfo;
    tokens: Allowance;
    /** Opens the form for this user's limit. */
    limit: () => void;
    changed: () => void;
  };

  let { user = $bindable(), tokens, limit, changed }: Props = $props();
  const id = $props.id();
  let removing = $state.raw<UserInfo>();
  let typed = $state("");
  const own = $derived(tokens.own.find((one) => one.user === user?.id));

  /** Closed first, because the question for proof is a dialog too. */
  async function run(work: (id: string) => Promise<void>, said: string) {
    const who = user ?? removing;
    user = removing = undefined;
    if (!who) return;
    try {
      if (await desk.call(async () => (await work(who.id), true))) toast(`${who.email} ${said}`);
    } catch (error) {
      toast(words(error));
    }
    changed();
  }

  const stop = (from: StopFrom, stopped: boolean) =>
    run((id) => api.stopUser({ id, from, stopped }), STOPPED[from][stopped ? "yes" : "no"]);

  function removeThem(event: Event) {
    event.preventDefault();
    void run(api.removeUser, "is removed.");
  }
</script>

<Dialog title={user?.email ?? ""} open={user !== undefined} onclose={() => (user = undefined)}>
  {#if user}
    <div class="inside">
      <p class="quiet">Joined {day(user.created_at)}.</p>
      <section>
        <h3>Shared AI</h3>
        <p>
          {own ? "A limit of their own" : "Like everyone"}: {inADay(own ? own.daily : tokens.everyone)}.
        </p>
        <div><Button onclick={limit}>Change the limit</Button></div>
      </section>
      <section>
        <h3>Sharing and publishing</h3>
        <p>
          {user.stopped_sharing ? "They cannot send private links." : "They can send private links."}
          {user.stopped_publishing
            ? "They cannot publish in the library."
            : "They can publish in the library."}
        </p>
        <div class="both">
          <Button onclick={() => stop("sharing", !user?.stopped_sharing)}
            >{user.stopped_sharing ? "Allow private links" : "Stop private links"}</Button
          >
          <Button onclick={() => stop("publishing", !user?.stopped_publishing)}
            >{user.stopped_publishing ? "Allow publishing" : "Stop publishing"}</Button
          >
        </div>
      </section>
      <section>
        <h3>{user.off ? "This account is switched off" : "Switch the account off"}</h3>
        <p>
          {user.off
            ? "They cannot sign in. Everything they had is still here, locked as before."
            : "They are signed out at once and cannot sign in until you switch it on again. Nothing is deleted."}
        </p>
        <div>
          <Button
            onclick={() =>
              user?.off
                ? run((id) => api.switchUser(id, false), "can sign in again.")
                : run((id) => api.switchUser(id, true), "is switched off.")}
            >{user.off ? "Switch on" : "Switch off"}</Button
          >
        </div>
      </section>
      {#if user.authenticator}
        <section>
          <h3>Lost their authenticator?</h3>
          <p>
            Without the codes, their password alone signs them in. Do this only if you are sure that
            it is them who asks. They see a notice about it.
          </p>
          <div>
            <Button onclick={() => run(api.removeCodes, "signs in without a code now.")}
              >Take the codes away</Button
            >
          </div>
        </section>
      {/if}
      <section>
        <h3>Remove the account</h3>
        <p>This deletes it with every story in it. Nobody can bring that back.</p>
        <div>
          <Button
            look="danger"
            onclick={() => {
              removing = user;
              typed = "";
              user = undefined;
            }}>Remove</Button
          >
        </div>
      </section>
    </div>
  {/if}
  {#snippet actions()}
    <Button onclick={() => (user = undefined)}>Close</Button>
  {/snippet}
</Dialog>

<Dialog
  title="Remove this account?"
  open={removing !== undefined}
  onclose={() => (removing = undefined)}
>
  <form {id} class="inside" onsubmit={removeThem}>
    <p>
      {removing?.email} loses every character, story and message for good, and what they published
      leaves the library. Reports about what they sent stay until you close them, and copies that others
      made stay with those people. If you only want them to stay out, switch the account off instead.
    </p>
    <TextField label="Type their email address to go on" autocomplete="off" bind:value={typed} />
  </form>
  {#snippet actions()}
    <Button onclick={() => (removing = undefined)}>Keep</Button>
    <Button
      look="danger"
      type="submit"
      form={id}
      disabled={typed.trim().toLowerCase() !== removing?.email.toLowerCase()}
      >Remove for good</Button
    >
  {/snippet}
</Dialog>

<style>
  .inside {
    display: grid;
    gap: 20px;
  }
  section {
    display: grid;
    gap: 8px;
  }
  .both {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .quiet {
    color: var(--mut);
  }
</style>
