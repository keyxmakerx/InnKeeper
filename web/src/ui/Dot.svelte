<script lang="ts">
  // Soft, so that it is seen by whoever looks and pulls nobody away. It stands still. The
  // button or link around it says in words what it means.
</script>

<span class="dot" aria-hidden="true"></span>

<style>
  .dot {
    position: absolute;
    top: var(--dot-top, 8px);
    right: var(--dot-right, 8px);
    width: 8px;
    height: 8px;
    border-radius: var(--r-round);
    background: var(--fill);
    /* For where it stands on a picture. */
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--night) 50%, #0000);
    opacity: 0.85;
  }
</style>
