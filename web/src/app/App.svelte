<script lang="ts">
  import Button from "../ui/Button.svelte";
  import TopFrame from "../ui/TopFrame.svelte";
  import { Entrance, here, lock, signOut } from "./account";

  const email = $derived(here.place.at === "open" ? here.place.account.email : "");
</script>

<Entrance>
  <!-- A placeholder until the story screens arrive. -->
  <TopFrame>
    <h1>You are in</h1>
    <p>Signed in as {email}. Your stories will live here soon.</p>
    <div>
      <Button icon="lock" onclick={lock}>Lock</Button>
      <Button icon="leave" onclick={signOut}>Sign out</Button>
    </div>
  </TopFrame>
</Entrance>

<style>
  p {
    margin-block: 10px 20px;
  }
  div {
    display: flex;
    gap: 10px;
  }
</style>
