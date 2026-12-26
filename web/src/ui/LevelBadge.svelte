<script lang="ts">
  import Icon from "./Icon.svelte";
  import { type Level, levelAbouts, levelNames } from "./library";

  let { level, large = false }: { level: Level; large?: boolean } = $props();
  const icons = { sfw: "leaf", nsfw: "flame", edge: "warning" } as const;
</script>

<!-- SFW, NSFW or Edge, on anything others published. The same colours on every page and picture. -->
<span class={["level", level, { large }]} title={levelAbouts[level]}>
  <Icon name={icons[level]} size={large ? 17 : 14} />{levelNames[level]}
</span>

<style>
  .level {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 26px;
    padding: 0 11px 0 8px;
    border: 1px solid;
    border-radius: var(--r-pill);
    box-shadow: 0 2px 10px -2px #0009;
    font: 700 13px/1 var(--ui);
    letter-spacing: 0.04em;
    white-space: nowrap;
  }
  .large {
    gap: 7px;
    min-height: 32px;
    padding: 0 12px 0 10px;
    font-size: 16px;
  }
  .sfw {
    border-color: #8fd0a8;
    background: #1d5a3b;
    color: #fff;
  }
  .nsfw {
    border-color: #ffb3c2;
    background: #a8123a;
    color: #fff;
  }
  .edge {
    border-color: #f2c14e;
    background: #140a0e;
    color: #f2c14e;
  }
</style>
