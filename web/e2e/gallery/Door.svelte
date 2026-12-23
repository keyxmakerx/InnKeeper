<script lang="ts">
  import Brand from "../../src/ui/Brand.svelte";
  import Button from "../../src/ui/Button.svelte";
  import SceneShow from "../../src/ui/SceneShow.svelte";
  import SourceLink from "../../src/ui/SourceLink.svelte";
  import TextField from "../../src/ui/TextField.svelte";
</script>

<div class="door">
  <header>
    <SceneShow>
      {#snippet top()}<Brand />{/snippet}
      <p class="line">Come in and close the door behind you.</p>
      <p>What you write is locked in your browser, and saved so only you can open it.</p>
    </SceneShow>
  </header>
  <main>
    <h1>Sign in</h1>
    <TextField label="Email" type="email" />
    <TextField label="Password" type="password" />
    <p><Button look="main" href="#home">Back to parts</Button></p>
    <SourceLink />
  </main>
</div>

<style>
  .door {
    display: grid;
    grid-template-columns: minmax(0, 1fr) clamp(400px, 36vw, 560px);
    height: 100dvh;
  }
  /* As in the app's Doorstep.svelte. */
  header {
    position: relative;
    min-height: 0;
    margin-right: -28px;
    isolation: isolate;
    --beside: 28px;
  }
  header::after {
    content: "";
    position: absolute;
    inset: 0 0 0 auto;
    width: 96px;
    background: linear-gradient(90deg, #0000, color-mix(in srgb, var(--bg) 22%, #0000) 45%, var(--bg));
    pointer-events: none;
  }
  .line {
    color: #fff;
    font: 600 clamp(29px, 3.4vw, 50px) / 1.06 var(--head);
    text-wrap: balance;
  }
  main {
    display: grid;
    align-content: center;
    gap: 18px;
    overflow: auto;
    padding: 32px;
  }
  @media (max-width: 820px) {
    .door {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: max(330px, 46svh) 1fr;
      height: auto;
    }
    header {
      margin: 0 0 -18px;
      --beside: 0px;
      --below: 18px;
    }
    header::after {
      inset: auto 0 0;
      width: auto;
      height: 64px;
      background: linear-gradient(#0000, var(--bg));
    }
    main {
      align-content: start;
      padding: 22px 16px 28px;
    }
  }
</style>
