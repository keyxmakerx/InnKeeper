<script lang="ts">
  import PersonaPicker from "../../src/app/characters/PersonaPicker.svelte";
  import type { Piece } from "../../src/protocol/Piece";
  import Switch from "../../src/ui/Switch.svelte";

  let personas = $state<Piece[]>([]);
  let value = $state<string>();
  let fails = $state(false);

  async function add(persona: Piece) {
    if (fails) throw new Error("not saved");
    personas.push(persona);
  }
</script>

<div class="page">
  <h1>Personas</h1>
  <Switch label="Saving fails" bind:checked={fails} />
  <section>
    <h2>You</h2>
    <PersonaPicker {personas} bind:value onadd={add} />
  </section>
</div>

<style>
  .page {
    display: grid;
    gap: 18px;
    max-width: 720px;
    padding: 24px 18px;
  }
</style>
