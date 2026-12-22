<script lang="ts">
  import Button from "../../../src/ui/Button.svelte";
  import { toast } from "../../../src/ui/toasts.svelte.ts";
  import Usage from "../../../src/ui/Usage.svelte";
  import { admins, days, weeks } from "./uses";

  let { admin = false }: { admin?: boolean } = $props();
  let asking = $state(false);
  let asked = $state("2 minutes ago");
  let used = $state(0.44);
  function onask() {
    asking = true;
    setTimeout(() => {
      asking = false;
      asked = "just now";
      used = 0.46;
    }, 900);
  }
  const again = $derived({ asked, asking, onask });
</script>

{#snippet change()}<div><Button small icon="edit" onclick={() => toast("Nothing to change in this preview")}>Change</Button></div>{/snippet}

<div class="page">
  <header><h1>AI services</h1><Button small icon="add" onclick={() => toast("Nothing to add in this preview")}>Add</Button></header>
  {#if admin}
    <section>
      <h2>Offered to everyone</h2>
      <div class="list">
        <Usage name="RedPill" shares={[{ label: "this week", used: 0.71, passed: 0.52, resets: "on Monday at 02:00" }]} counts={weeks([640, 910, 720, 1180])} span="4 weeks" note={admins} {...again}>{@render change()}</Usage>
        <Usage name="OpenRouter" balance={{ left: "$1.90", line: "$6.35 used this month", low: true }} counts={weeks([88, 140, 97, 61])} span="4 weeks" note={admins} {...again}>{@render change()}</Usage>
        <Usage name="Home server" counts={weeks([320, 210, 405, 377])} span="4 weeks" note={admins}>{@render change()}</Usage>
      </div>
    </section>
  {:else}
    <section>
      <h2>Your own</h2>
      <div class="list">
        <Usage name="RedPill" shares={[{ label: "this week", used, passed: 0.52, resets: "on Monday at 02:00" }]} counts={days([41, 12, 0, 66, 58, 23, 37])} note="Only you see this." {...again}>{@render change()}</Usage>
        <Usage name="NanoGPT" shares={[{ label: "for text this week", used: 0.31, passed: 0.52, resets: "on Monday at 01:00" }, { label: "for pictures today", used: 0.6, resets: "at midnight" }]} counts={days([12, 0, 0, 24, 31, 8, 5])} note="Only you see this." {...again}>{@render change()}</Usage>
        <Usage name="OpenRouter" balance={{ left: "$7.42", line: "$1.13 used this week" }} counts={days([8, 0, 14, 21, 5, 0, 9])} note="Only you see this." {...again}>{@render change()}</Usage>
        <Usage name="Featherless" counts={days([18, 25, 9, 31, 44, 12, 20])} note="Only you see this.">{@render change()}</Usage>
      </div>
    </section>
    <section>
      <h2>Offered by this server</h2>
      <div class="list">
        <Usage name="Evening model" shares={[{ label: "of your replies today", used: 0.925, resets: "at midnight" }]} counts={days([30, 62, 11, 0, 75, 80, 74])} note="These are your own replies. InnKeeper shows them to nobody else." />
        <Usage name="Quiet model" counts={days([0, 0, 4, 0, 11, 2, 0])} note="These are your own replies. InnKeeper shows them to nobody else." />
      </div>
    </section>
  {/if}
</div>

<style>
  .page {
    display: grid;
    gap: 18px;
    max-width: 560px;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  section {
    display: grid;
    gap: 6px;
  }
  h2 {
    font: 600 14px var(--ui);
    color: var(--mut);
  }
  .list {
    padding: 4px;
    background: var(--panel);
    border-radius: 16px;
    box-shadow: 0 1px 3px #0002;
  }
</style>
