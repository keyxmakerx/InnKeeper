<script lang="ts">
  import Icon from "./Icon.svelte";
  import { type Level, levelAbouts, levelNames } from "./library";

  type Props = {
    /** Without one it says quietly that nothing was chosen. */
    level: Level | null;
    large?: boolean;
    /** Shown to a mouse that rests on it. Nobody else sees a story of one's own, so there it is left out. */
    about?: string;
  };
  let { level, large = false, about = level ? levelAbouts[level] : "" }: Props = $props();
  const icons = { sfw: "leaf", nsfw: "flame", edge: "warning" } as const;
</script>

<!-- SFW, NSFW or Edge, on anything others published and on stories of one's own. The same colours
     on every page and picture. -->
<span class={["level", level ?? "none", { large }]} title={about || undefined}>
  <Icon name={level ? icons[level] : "quill"} size={large ? 17 : 14} />{level ? levelNames[level] : "As you write"}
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
  .none {
    border-color: var(--edge);
    background: var(--panel);
    box-shadow: none;
    color: var(--ink);
    font-weight: 600;
    letter-spacing: 0;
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
