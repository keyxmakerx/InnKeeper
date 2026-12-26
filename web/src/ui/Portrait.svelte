<script lang="ts">
  import { type Accent, voiceClass } from "./theme";

  type Props = {
    name: string;
    /** An address made from the decrypted picture. Never one on another server. */
    src?: string;
    accent?: Accent;
    /** Tiny stands in a row of others, small beside a line of text. Full takes
        the width it is given. */
    size?: "tiny" | "small" | "medium" | "large" | "full";
    /** Fetched before it comes into view. */
    eager?: boolean;
  };

  let { name, src, accent = "gray", size = "medium", eager = false }: Props = $props();
</script>

<!-- A face. The name is always written beside it, so it is not read twice. -->
<span class={["face framed", size, voiceClass(accent)]} aria-hidden="true">
  {#if src}
    <img {src} alt="" loading={eager ? "eager" : "lazy"} decoding="async" />
  {:else}
    {[...name.trim()][0] ?? ""}
  {/if}
</span>

<style>
  .face {
    display: grid;
    flex: none;
    place-items: center;
    overflow: hidden;
    border-radius: min(var(--r-face), var(--round, 14px));
    background: var(--voice-deep);
    color: #fff;
    font: 700 20px/1 var(--head);
  }
  .tiny {
    width: 30px;
    height: 32px;
    --round: 9px;
    font-size: 15px;
  }
  .tiny + :global(.tiny) {
    margin-left: -7px;
  }
  .small {
    width: 40px;
    height: 44px;
    --round: 11px;
  }
  .medium {
    width: 56px;
    height: 64px;
    font-size: 27px;
  }
  .large {
    width: 84px;
    height: 98px;
    font-size: 40px;
  }
  .full {
    width: 100%;
    aspect-ratio: 1 / 1.12;
    font-size: 48px;
  }
  img {
    width: 100%;
    height: 100%;
    object-position: 50% 15%;
    animation: fade 0.6s ease-out;
  }
  @media (max-width: 640px) {
    .large {
      width: 60px;
      height: 70px;
    }
  }
</style>
