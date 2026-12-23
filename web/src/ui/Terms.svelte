<script lang="ts" module>
  /** What is sent once both boxes are ticked. `terms` is the version of the text
      below. When it changes in a way that matters, raise it here and `TERMS` in
      `crates/inn-protocol/src/terms.rs`, and everybody is asked again. Where it is
      sent, the types notice if the two differ. */
  export const AGREED = { adult: true, terms: 1 } as const;
</script>

<script lang="ts">
  /** `host`: for whoever runs the server. */
  let { host = false }: { host?: boolean } = $props();
</script>

<!-- Between a person and whoever runs the server they are on. Only what is true of
     InnKeeper belongs here, in words that everybody understands. -->
<div class="terms">
  <p>
    InnKeeper is for making up stories with an AI. These terms are between
    {host
      ? "you, who run this server, and everybody you let in. They count for you too."
      : "you and whoever runs this server."}
  </p>
  <section>
    <h2>Adults only</h2>
    <p>
      You are 18 or older, and of age where you live if that comes later. Nobody younger may use
      your account.
    </p>
  </section>
  <section>
    <h2>The stories are made up</h2>
    <p>
      They can be sexual, violent or dark. An AI writes much of them, and what it says can be wrong.
      Don’t rely on it for anything real.
    </p>
  </section>
  <section>
    <h2>Never with minors</h2>
    <p>Nothing sexual about anybody under 18. Not in stories, not in pictures, not anywhere here.</p>
  </section>
  <section>
    <h2>You answer for what you do here</h2>
    <p>
      That goes for what you write, upload, publish and share. Keep to the law where you live, don’t
      use InnKeeper to hurt or harass real people, and publish only what you may publish.
    </p>
  </section>
  <section>
    <h2>Who can read what</h2>
    <p>
      Your saved stories are locked, and whoever runs this server can’t open them. They do see your
      email address, what you publish, and anything shared that somebody reports to them. They also
      see some things around your stories, such as how many there are and who plays with whom.
    </p>
    <p>They could change the program itself, so only use the server of somebody you trust.</p>
    <p>
      The AI that writes with you gets the text it needs. If this server offers that AI, the text
      passes through the server on its way. AI services have terms of their own.
    </p>
  </section>
  <section>
    <h2>What whoever runs this server may do</h2>
    <p>Take down what is published or shared, close accounts, and stop running the server.</p>
  </section>
  <section>
    <h2>Keep your keys</h2>
    <p>
      Your stories open only with your password, your passkey or your recovery code. If you lose
      them all, nobody can bring your stories back.
    </p>
  </section>
  <section>
    <h2>No guarantee</h2>
    <p>
      InnKeeper is free software and comes as it is. It can fail, and stories can be lost. Save a
      copy of what matters to you.
    </p>
  </section>
  <p>
    If these terms change in a way that matters, you are asked again. The server keeps only which
    version you agreed to, and when.
  </p>
</div>

<style>
  .terms {
    display: grid;
    gap: 16px;
    line-height: 1.5;
  }
  section {
    display: grid;
    gap: 6px;
  }
  h2 {
    font-size: 19px;
  }
  section p {
    color: var(--mut);
  }
</style>
