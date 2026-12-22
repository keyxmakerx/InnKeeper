<script lang="ts">
  import Icon from "./Icon.svelte";

  type Props = {
    ideas: readonly string[];
    /** Puts it in the message box, or sends it. */
    onpick: (idea: string) => void;
  };

  let { ideas, onpick }: Props = $props();
</script>

<ul aria-label="Ideas for what to do">
  {#each ideas as idea, index (index)}
    <li>
      <button type="button" onclick={() => onpick(idea)}>
        <Icon name="next" size={15} /><span>{idea}</span>
      </button>
    </li>
  {/each}
</ul>

<style>
  li {
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  button {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 46px;
    padding: 6px 4px;
    border-radius: var(--r);
    color: var(--acc);
    font-weight: 600;
    line-height: 1.35;
    text-align: left;
  }
  button:hover {
    background: var(--soft);
  }
</style>
