<script lang="ts">
  import Button from "../../../ui/Button.svelte";

  type Props = { name: string; onlook: () => void; onclose: () => void };
  let { name, onlook, onclose }: Props = $props();
</script>

<div>
  <h3>{name}</h3>
  <p>It is marked as a spoiler, to be found out by playing.</p>
  <span>
    <Button small icon="show" onclick={onlook}>Show it anyway</Button>
    <Button small onclick={onclose}>Leave it covered</Button>
  </span>
</div>

<style>
  div {
    display: grid;
    gap: 10px;
    padding: 16px 18px;
  }
  span {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
</style>
