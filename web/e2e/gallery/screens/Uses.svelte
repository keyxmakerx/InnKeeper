<script lang="ts">
  import Button from "../../../src/ui/Button.svelte";
  import Panel from "../../../src/ui/Panel.svelte";
  import { toast } from "../../../src/ui/toasts.svelte.ts";
  import Usage from "../../../src/ui/Usage.svelte";
  import { admins, days, weeks } from "./uses";

  let { admin = false }: { admin?: boolean } = $props();
  let asking = $state(false);
  let asked = $state("2 minutes ago");
  let used = $state(0.44);
  function ask() {
    asking = true;
    setTimeout(() => {
      asking = false;
      asked = "just now";
      used = 0.46;
    }, 900);
  }
</script>

{#snippet name(title: string, line: string)}
  <header>
    <div><h3>{title}</h3><p>{line}</p></div>
    <div class="buttons"><Button small icon="edit" onclick={() => toast("Nothing to change in this preview")}>Change</Button></div>
  </header>
{/snippet}

<div class="page">
  <h1>AI services</h1>
  {#if admin}
    <p class="mut">Everyone who has joined can use the models here, at your cost.</p>
    <article>
      {@render name("RedPill", "Offered to everyone. 3 models in use")}
      <Usage shares={[{ label: "this week", used: 0.71, passed: 0.52, resets: "on Monday at 02:00" }]} counts={weeks([640, 910, 720, 1180])} note={admins} {asked} {asking} onask={ask} />
    </article>
    <article>
      {@render name("OpenRouter", "Offered to everyone. 1 model in use")}
      <Usage balance={{ left: "$1.90", line: "$6.35 used this month", low: true }} counts={weeks([88, 140, 97, 61])} note={admins} {asked} {asking} onask={ask} />
    </article>
    <article>
      {@render name("Home server", "On your own network. 2 models in use")}
      <Usage silent="It runs on your own computer, so there is no limit to watch." counts={weeks([320, 210, 405, 377])} note={admins} />
    </article>
  {:else}
    <p class="mut">An AI writes the replies in your stories. Whoever runs it can read what is sent to it, so pick one you trust.</p>
    <Panel title="Your own" icon="key">
      <article>
        {@render name("RedPill", "Your weekly plan")}
        <Usage shares={[{ label: "this week", used, passed: 0.52, resets: "on Monday at 02:00" }]} counts={days([41, 12, 0, 66, 58, 23, 37])} note="Only you see this." {asked} {asking} onask={ask} />
      </article>
      <article>
        {@render name("OpenRouter", "You pay for what you use")}
        <Usage balance={{ left: "$7.42", line: "$1.13 used in the last 7 days" }} counts={days([8, 0, 14, 21, 5, 0, 9])} note="Only you see this." {asked} {asking} onask={ask} />
      </article>
      <article>
        {@render name("Featherless", "Your monthly plan")}
        <Usage counts={days([18, 25, 9, 31, 44, 12, 20])} note="Only you see this." />
      </article>
    </Panel>
    <Panel title="Offered by this server" icon="house">
      <article>
        <header><div><h3>Evening model</h3><p>RedPill, paid for by whoever runs this server</p></div></header>
        <Usage shares={[{ label: "of your replies today", used: 0.925, resets: "at midnight" }]} counts={days([30, 62, 11, 0, 75, 80, 74])} note="These are your own replies. InnKeeper shows them to nobody else." />
      </article>
      <article>
        <header><div><h3>Quiet model</h3><p>Home server</p></div></header>
        <Usage silent="No limit is set for you here." counts={days([0, 0, 4, 0, 11, 2, 0])} note="These are your own replies. InnKeeper shows them to nobody else." />
      </article>
    </Panel>
  {/if}
</div>

<style>
  .page {
    display: grid;
    gap: 22px;
    max-width: 760px;
  }
  article {
    display: grid;
    gap: 12px;
    padding: 14px 0 6px;
  }
  article + article {
    border-top: 1px solid var(--line);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  h3 {
    font-size: 22px;
  }
  header p,
  .mut {
    margin: 0;
    color: var(--mut);
  }
</style>
