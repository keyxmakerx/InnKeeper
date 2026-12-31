# Releasing

**The first image needs the owner's yes.** From then on, a tag publishes one.

1. In a pull request, set the new version in `Cargo.toml`, run
   `cargo test -p innkeeper-server --test upgrade -- --ignored`, and commit the
   file it writes to `server/tests/databases/`. From now on every change is
   tested against a database of this version. If another migration comes in
   before the tag, write the file again. After the tag, never change or delete
   it, or a migration it was made with.
2. Write what is new in `docs/releases/`, in a file named like the version, such
   as `0.1.0.md`, and merge it before the tag. `release-pages.yml` puts it on the
   release's page on GitHub. A text that is mended later is put there too, and
   one that was changed on GitHub itself is overwritten. Without a file the page
   stays as it is, and the images are published all the same.
3. When all is merged, start "CI" by hand on main: on GitHub under Actions, CI,
   Run workflow. Main trusts what a pull request has passed, and this run does
   not: it tests everything again, without a stored cache. When it and every
   check on main have passed, tag that commit:
   `git tag v0.1.0 COMMIT && git push origin v0.1.0`. Or publish a new release with
   that tag on GitHub, while main stands on that commit. Its text can stay empty.
4. `release.yml` checks the tag, builds and tries the image on both kinds of
   processor, and publishes `ghcr.io/keyxmakerx/innkeeper` with a signature and
   the list of what is inside. It does the same with `innkeeper-voice`, the
   helper that reads aloud. If one of them fails, neither is published.
5. After the very first one, the owner makes both packages public once: on GitHub
   under Packages, innkeeper, Package settings, Change visibility, and the same
   for innkeeper-voice.

To let somebody try a version before it is ready, tag a commit on main such as
`v0.1.0-beta.1`. It passes the same checks, also the run by hand, and is published under that name, but
never as `latest`: whoever wants it sets `INNKEEPER_VERSION=0.1.0-beta.1`. A mend
of it that can't wait for the next one is `v0.1.0-beta.1.1`. From
then on no migration in it may change, because a database out there has run it. If
another one comes before `v0.1.0`, rename `0.1.0.sql` to `0.1.0-beta.1.sql` and
write a new `0.1.0.sql` beside it.

Anyone can check that an image was built here from this code:

```
gh attestation verify oci://ghcr.io/keyxmakerx/innkeeper:0.1.0 --repo keyxmakerx/InnKeeper
```

The licences of everything others made are in the image at
`/usr/share/doc/innkeeper/licences.txt`. `scripts/licences.mjs` writes the list.
