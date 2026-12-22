<script lang="ts">
  import { encode } from "uqr";

  let { text, label }: { text: string; label: string } = $props();

  const code = $derived(encode(text, { ecc: "M", border: 4 }));
  const path = $derived(
    code.data
      .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")))
      .join(""),
  );
</script>

<!-- Always dark on white, or phones cannot read it. -->
<svg viewBox="0 0 {code.size} {code.size}" role="img" aria-label={label} shape-rendering="crispEdges">
  <rect width="100%" height="100%" fill="#fff" />
  <path d={path} fill="#000" />
</svg>

<style>
  svg {
    display: block;
    width: min(220px, 100%);
    border-radius: var(--r);
  }
</style>
