<script lang="ts">
  /**
   * Whose password a form is about, where the page does not show it, so that a
   * password manager offers and changes the right one.
   */
  let { email }: { email: string } = $props();
</script>

<div hidden>
  <input type="email" name="email" autocomplete="username" readonly tabindex="-1" value={email} />
</div>
