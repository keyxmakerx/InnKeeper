<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Icon from "../../ui/Icon.svelte";
  import type { IconName } from "../../ui/icons";
  import Road, { STEPS } from "./Road.svelte";

  const next: { icon: IconName; href: string; name: string; about: string }[] = [
    {
      icon: "people",
      href: "#people",
      name: "Invite yourself and others",
      about: "This admin account cannot play. An invite makes you a second account for that. Let your password manager save it as a new login, not in place of this one.",
    },
    {
      icon: "key",
      href: "#services",
      name: "Add an AI service",
      about: "One that everybody here may use. Guests can also bring their own.",
    },
    {
      icon: "mail",
      href: "#email",
      name: "Set up email",
      about: "So that people can choose a new password when they forget theirs.",
    },
    {
      icon: "box",
      href: "#backups",
      name: "Turn on backups",
      about: "A locked copy every night, so that a broken disk loses nothing.",
    },
  ];
</script>

<Road step={STEPS.length} title="The inn is open">
  <p>These come next, in any order and whenever you like.</p>
  <ul>
    {#each next as { icon, href, name, about } (href)}
      <li>
        <a {href} aria-describedby="{icon}-about">
          <Icon name={icon} size={24} />
          <span class="name">{name}</span>
          <span class="about" id="{icon}-about">{about}</span>
        </a>
      </li>
    {/each}
  </ul>
  <div class="on"><Button look="main" href="#people">Go to the admin pages</Button></div>
</Road>

<style>
  ul {
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  a {
    display: grid;
    grid-template-columns: 24px minmax(0, 1fr);
    align-items: center;
    gap: 0 16px;
    padding: 14px 8px;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
    color: inherit;
    text-decoration: none;
  }
  a:hover {
    background: var(--soft);
  }
  a :global(svg) {
    grid-row: 1 / 3;
    color: var(--acc);
  }
  .name {
    font-weight: 700;
  }
  .about {
    color: var(--mut);
    font-size: 15px;
  }
</style>
