# Installing InnKeeper

For the person who runs the server. You need:

- A Linux machine with Docker and 2 GB of free memory.
- A program that runs compose files, such as [Arcane](https://getarcane.app),
  [Portainer](https://docs.portainer.io/start/install-ce) or
  [Dockge](https://github.com/louislam/dockge). You can also do it all
  [with commands](#with-commands).
- A name such as `inn.example` that leads to your home, and a reverse proxy that
  gives it https. Without https, browsers switch off the encryption InnKeeper
  depends on, so it works only at `localhost`.

Below, `inn.example` stands for your own name.

1. [First start](#first-start)
2. [Your reverse proxy](#your-reverse-proxy)
3. [Limit password guessing](#limit-password-guessing)
4. [Connect an AI](#connect-an-ai)
5. [Send email](#send-email)
6. [Let people sign up by themselves](#let-people-sign-up-by-themselves)
7. [Back up](#back-up)
8. [Update](#update)
9. [Somebody forgot their password](#somebody-forgot-their-password)
10. [An admin cannot get in any more](#an-admin-cannot-get-in-any-more)
11. [With commands](#with-commands)
12. [If something does not work](#if-something-does-not-work)

## First start

1. Open [compose.yaml](../compose.yaml) and copy all of it.
2. Paste it into a new project named `innkeeper`. Nothing in it has to be changed.
   - **Arcane:** Projects, Create Project. Click "My New Project" to change the name,
     and paste the file in place of the example. Then press Create Project.
   - **Portainer:** Stacks, Add stack, Web editor.
   - **Dockge:** Compose.

   As long as only the test version is out, add the [setting](#settings)
   `INNKEEPER_VERSION=0.1.0-beta.4`. Without it nothing can be downloaded.
3. If your proxy runs in a container, [add two settings](#a-proxy-in-a-container).
4. Start it. In Arcane, press Up.
5. [Point your proxy at it](#your-reverse-proxy).
6. Look for the **setup code** in the log. In Arcane, open Services and press Start
   beside Logs. The code proves that the server is yours. Every start makes another
   one until the setup is done. You can also choose your own, of at least 12
   characters, as the [setting](#settings) `INNKEEPER_SETUP_CODE`.
7. Open `https://inn.example`. It leads you through the rest: the setup code, your
   admin account, and an authenticator app on your phone.

In `/admin` you then invite people, connect an AI and switch on
[backups](#back-up). **Your admin account cannot play.** To play, invite yourself
and make an ordinary account.

**On a phone,** people can put the app on their home screen: "Add to Home screen" in the
menu of Chrome, or in the Share menu of Safari. It then opens without the browser's bars.
An iPhone may ask them to sign in once more there.

The address where you do the setup becomes the app's address. To move to another
one later, fill in `INNKEEPER_ORIGIN`, such as `https://inn.example`. Passkeys
belong to one address and must then be added again.

### Settings

Nearly everything is set in `/admin`. The few things that Docker has to know are
settings, one `NAME=value` on each line. The compose file explains them all.

- **Arcane:** in the project under Configuration, press the first sign beside Files
  and make a file named `.env`. Write the lines there, press Save, then Redeploy.
- **Portainer:** "Environment variables" below the editor, then Update the stack.
- **Dockge:** the field named `.env`, then Deploy.

## Your reverse proxy

InnKeeper answers at port 8080 of this machine. Send everything for `inn.example`
there.

**Two things matter for safety:**

- The proxy must not change or remove InnKeeper's security headers, or add
  scripts to its pages. Switch off "page optimizing" and the like at services
  such as Cloudflare. [Check it](#check-the-headers) once.
- The proxy must let uploads of up to 80 MB through. Only nginx needs to be told.

### A proxy on the same machine

Caddy, in the `Caddyfile`:

```
inn.example {
	reverse_proxy 127.0.0.1:8080
}
```

nginx, inside the `server` block that has your certificate:

```
client_max_body_size 80m;
proxy_set_header Host $host;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;

location / {
    proxy_pass http://127.0.0.1:8080;
}
```

### A proxy in a container

A container cannot reach `127.0.0.1` of the machine, so InnKeeper joins the
proxy's network. Find that network's name, in Arcane or Portainer under Networks.
For one named `proxy`, add two [settings](#settings):

```
INNKEEPER_NETWORK=proxy
INNKEEPER_NETWORK_EXISTS=true
```

Then use `innkeeper:8080` in the proxy in place of `127.0.0.1:8080`.

The way from the proxy to InnKeeper is not encrypted, so best is a network that holds
only these two. Two InnKeepers on one network both answer to `innkeeper`. Use the
container's name there, such as `innkeeper2-innkeeper-1`.

**Nginx Proxy Manager.** Its network is often named `npm_default`. Add a proxy
host with your domain name, scheme `http`, forward host `innkeeper` and port
`8080`. Under SSL, ask for a certificate and switch on "Force SSL".

**Traefik.** Add labels to `innkeeper` in the compose file. `websecure` and
`letsencrypt` stand for the names in your own Traefik settings:

```yaml
    labels:
      traefik.enable: "true"
      traefik.docker.network: proxy
      traefik.http.routers.inn.rule: Host(`inn.example`)
      traefik.http.routers.inn.entrypoints: websecure
      traefik.http.routers.inn.tls.certresolver: letsencrypt
      traefik.http.routers.inn.service: inn
      traefik.http.services.inn.loadbalancer.server.port: "8080"
```

### A proxy on another machine

Give this machine's address in your home network in `INNKEEPER_LISTEN`, such as
`192.168.1.20`, and use it in the proxy in place of `127.0.0.1`.

The way between the two machines is then not encrypted. Do this only in a
network where you trust every device. Everybody in it can reach the port, and
`ufw` does not change that, because Docker opens its ports past it.

### Safer: only allow /admin at an address of its own

With `/admin` at the same address, a flaw in the app could reach an admin who is
signed in. A second name keeps them apart, and lets you open that name only at
home. It is easiest to do this before the setup:

1. Fill in both `INNKEEPER_ORIGIN`, such as `https://inn.example`, and
   `INNKEEPER_ADMIN_ORIGIN`, such as `https://inn-admin.example`.
2. Give a free port of this machine as `INNKEEPER_ADMIN_PORT`, such as `8081`. A
   proxy in a container does not need this.
3. Send all of `inn-admin.example` to port 8081, in the same way as the first name
   to 8080. For Traefik, that is a second router and a second service.

`/admin` then answers "not found" at `inn.example`, and a new server leads you to
the second name for the setup.

**If you have only one address**, let the proxy refuse `/admin` from outside. In
Caddy:

```
inn.example {
	@outside {
		path /admin*
		not remote_ip private_ranges
	}
	respond @outside 404
	reverse_proxy 127.0.0.1:8080
}
```

In nginx, with the range of your own home network:

```
location /admin {
    allow 192.168.1.0/24;
    deny all;
    proxy_pass http://127.0.0.1:8080;
}
```

In Nginx Proxy Manager, open the proxy host and paste this under Advanced, or
behind the gear, also with your own range:

```
location /admin {
    allow 192.168.1.0/24;
    deny all;
    include conf.d/include/proxy.conf;
}
```

For Traefik, add these labels to the ones above:

```yaml
      traefik.http.routers.inn-admin.rule: Host(`inn.example`) && PathPrefix(`/admin`)
      traefik.http.routers.inn-admin.entrypoints: websecure
      traefik.http.routers.inn-admin.tls.certresolver: letsencrypt
      traefik.http.routers.inn-admin.service: inn
      traefik.http.routers.inn-admin.middlewares: inn-home
      traefik.http.middlewares.inn-home.ipallowlist.sourcerange: 192.168.1.0/24
```

If another proxy or a service such as Cloudflare stands in front of yours, every
visitor comes from there. Set the limit there in that case.

**Check it from outside.** Switch off Wi-Fi on your phone and open
`https://inn.example/admin`, or `/admin` at the second name if only your home may
open that one. No page to sign in may appear. If one does, everybody looks to your
proxy as if they were at home, which a tunnel or a second proxy can cause. If
instead you are refused at home, your router sends you around by its outer address:
let the name lead straight to the proxy inside your network.

### Check the headers

In the browser, open `https://inn.example`, press F12, choose Network, load the
page again and click the first line. Under "Response headers" there must be
`content-security-policy`, which begins with `default-src 'none'`, and
`cross-origin-opener-policy: same-origin`.

## Limit password guessing

InnKeeper always slows down guessing at one account. To also stop one visitor
who tries many accounts, it has to know who is who, and only your proxy can tell
it. Until you name the proxy, that second limit is off. Fill in
`INNKEEPER_TRUSTED_PROXY`:

| Your proxy | Value |
|---|---|
| On the same machine | `172.16.0.0/12` |
| In a container | The range of the proxy's network. Arcane and Portainer show it under Networks as the subnet |
| On another machine | That machine's address, such as `192.168.1.5` |

Then start InnKeeper again. Name no more than this: whatever is in that range
can pretend to be any visitor. A wrong value is worse than none, because
all visitors then count as one, and a few wrong passwords can hold up everybody
for ten minutes. If the proxy sends no address, the log says so after the next
sign-in.

If another proxy or a service such as Cloudflare stands in front of yours, name
its addresses too, separated by spaces.

## Connect an AI

You can offer an AI to everybody in `/admin`. People can also add their own in
the app. The difference is who calls it:

| AI | Offered by you | Added by a user |
|---|---|---|
| OpenAI, Anthropic, Gemini, OpenRouter, xAI, RedPill, NanoGPT, Arli AI, Lebrel | Works everywhere | Works everywhere, also on phones |
| Featherless, Infermatic | Their personal plans are for one person. With another plan, pick "Something else" and enter their address | Works everywhere, also on phones |
| Hemmingway Unlocked | No, its plans are for one person | Works everywhere, also on phones |
| A program on the server, such as Ollama | Works everywhere, also on phones | See the last row |
| A program on the user's own computer | No | Works on that computer only, not on their phone |
| Another machine at home, with plain http | Works everywhere, also on phones | No, browsers refuse it |
| Any other address with https | Works everywhere | Works once you name it in `INNKEEPER_EXTRA_AI_ORIGINS`, if the program allows calls from your address |

So for an AI at home that should work on phones, offer it in `/admin`.

**An AI program on the same machine.** Inside the container, `localhost` is the
container. Use `host.docker.internal` in its place, for example
`http://host.docker.internal:11434/v1` for Ollama. Such programs usually answer
only to their own machine, and a container counts as another one. Ollama takes an
address in `OLLAMA_HOST`: `172.17.0.1:11434` is Docker's side of the machine,
where your home network normally has no way in.
[Ollama explains where to set it](https://docs.ollama.com/faq). If a firewall
runs on the machine, it must let Docker in:
`sudo ufw allow from 172.16.0.0/12 to any port 11434`.

**Without a graphics card**, choose a small model. Some models think before they
answer, which can then take minutes. Switch the thinking off in the program that
runs the model, if it has a setting for it.

**An AI program in a container** needs a network with InnKeeper. Add InnKeeper's to
the compose file of that program, under `networks:` of its service and at the end. It
is named `innkeeper_default`, or as you gave it in `INNKEEPER_NETWORK`:

```yaml
networks:
  innkeeper_default: { external: true }
```

### Helpers

Three optional programs are in the compose file and switched off. One
[setting](#settings) switches them on, with a comma between two:

```
COMPOSE_PROFILES=director,voices
```

| Word | What it does | Needs |
|---|---|---|
| `director` | [Chooses who speaks next](#the-scene-director) | 3 GB of memory, 1 GB of disk |
| `director-vulkan` | The same on a graphics chip, in place of `director` | 3 GB of memory, 1 GB of disk |
| `voices` | [Reads replies aloud](#voices) | 2 GB of memory, 2 GB of disk |
| `maple` | [For the AI service Maple](#maple) | Very little |

Then start the project again, with Redeploy in Arcane, and add the helper in `/admin`
under AI services.

Arcane then says "Partially running", because the small program that downloads
something first has done its work and ended.

**To switch one off,** remove its service in `/admin` first. Docker leaves a helper
running if only its word is gone, so it takes these steps. Nothing that is stored gets
lost:

- **Arcane:** press Down, take the word away in `.env`, press Save, then Up.
- **Portainer:** take the word away, press Update the stack, then stop the stack and
  start it again.
- **Dockge:** choose "Stop & Inactive", take the word away, then Deploy.

The scene director and the voices each use 4 processor threads. **On a machine with
fewer,** set `INNKEEPER_DIRECTOR_CPUS` or `INNKEEPER_VOICE_CPUS` to as many as it has,
or Docker refuses to start them.

### The scene director

A small AI that only chooses, for example who speaks next. It runs on this machine.
Once it is started, press "Look for it" in `/admin` under AI services.

Use `director` or `director-vulkan`, not both: Docker refuses the second with "Address
already in use". To change from one to the other, switch the first one off as above.

On a graphics chip it needs a driver for Vulkan, which Linux has for chips by AMD and
Intel. If there are two chips, name the other one in `INNKEEPER_DIRECTOR_CHIP`, such
as `/dev/dri/renderD129`. What to do without internet access stands in the compose
file.

### Voices

A small program that reads replies aloud, with 54 voices in English, Spanish, French,
Hindi, Italian, Japanese, Portuguese and Chinese. It runs on this machine, on the
processor. The first start downloads the voices, about 350 MB. After that nothing goes
out, and nothing that is read aloud is kept or logged. Add it as "Voices on this server".

People can also use a service of their own that reads aloud in OpenAI's format, or the
voices of their device. For those, nothing has to be switched on here.

### Maple

Maple says that it runs its models on protected computers, where nobody can read
along. It works only through a small program of its own, which locks the text before
it leaves. InnKeeper checks neither.

**To offer it to everybody,** switch the helper `maple` on, and add "Maple" with your
key. The key does not belong in the settings. What people write is readable inside the
helper for a moment, as with every AI that you offer. Maple's terms allow serving
others only through its paid API, under conditions
([section 5.4](https://maple.ai/terms)).

**For a key of your own,** run
[Maple's program](https://maple.ai/docs/proxy) on the computer you play on, not on
the server, or the server's owner could read along. Enter the key in InnKeeper and
leave it out of Maple's program: otherwise every website you visit could write with
your account. This does not work on a phone.

## Send email

InnKeeper works without email. With it, people who forget their password can choose a
new one by themselves, and you can [open the sign-up](#let-people-sign-up-by-themselves).

1. Look up "SMTP" in the help of your email provider. It lists a server, a port and a
   user name. Many providers want an app password in place of your own.
2. In `/admin`, open Email, enter them and press Save.
3. Press "Send a test message". It goes to your own address.

These links go only to addresses that their owner has confirmed. Whoever joined before email
was set up is asked to do that in the app.

## Let people sign up by themselves

At first, people join only with an invite from you. To let in anybody who finds the
address, connect [email](#send-email), then switch on "Anyone can sign up" in `/admin`
under Sign-up. Whoever signs up gets a link by email, which shows that the address is
theirs.

These people are **visitors**. Under Sign-up you choose what they get:

| | At first |
|---|---|
| Your shared AI | No, they bring their own. In a story that a member hosts, the member's AI answers them too |
| Publishing in the library | No, they only read it, also what members published before |
| How many visitors | 50, then the sign-up closes by itself |
| Space for each | 250 MB |

If you open your shared AI to them, you also set how much each may use in a day. To give
one person what the people you invited have, open People, press Manage beside their name,
then "Make them a member".

If you switch the sign-up off again, the visitors who are there stay.

Set `INNKEEPER_TRUSTED_PROXY` as in [Limit password guessing](#limit-password-guessing)
before you open the sign-up, so that InnKeeper can slow down a single visitor who asks
again and again.

## Back up

Under Backups in `/admin`:

1. Make a **restore code**. It is shown once, and you type it back to show that you
   have it. Write it down and keep it away from the server. Every backup is locked
   with it. **Without it, no backup can be opened, by anybody.**
2. Switch on nightly backups, and choose how many days to keep them.
3. Copy them to another machine now and then, because a backup on the same disk is
   lost with it. You can download each one, or let another program copy the volume
   `backups`. To have them on another disk, give a folder there as `INNKEEPER_BACKUPS`.

A backup is one file with everything in it, also the server secret that password
sign-in depends on. What people wrote stays locked in it a second time, with keys
that only they have.

Whoever has both the file and the restore code sees what an admin with full access
to the server sees: who has an account, with the email address, when and how much
each person stores, and the keys of the AI services you offer. A new password does
not protect older backups: they still open with the old one. A deleted chat stays
in older backups until they are deleted too.

How much one person used the AI is in no backup. Backups made by a version from
before 23 December 2026 do have it, by day, so delete them when you no longer need
them.

If you lose the restore code, make a new one. It counts for the backups made from
then on.

### Bring a backup back

This works only on a server that has not been set up yet, so nothing can be
overwritten by mistake.

1. If InnKeeper still runs, stop its stack, but do not delete it.
2. Make a new one as in [First start](#first-start), under another name, such as
   `innkeeper2`, with the same [settings](#settings) and one more,
   `INNKEEPER_HELPER_RANGE=10.214`. Without it, Docker says "Pool overlaps". Its
   storage is new and empty. As the old one is stopped, your proxy reaches the new one.
3. Open the address. Enter the setup code, choose to bring back a backup, and give
   the file and its restore code.
4. When all is well, delete the old stack and its volumes.

Everybody has to sign in again. Open invites, emailed links and links to shared
stories stop working, and nobody can sign up without an invite until you allow it
again. Browsers that have newer things than the backup notice it
and offer to send them again. A backup from an older version works in a newer
one, but not the other way round.

Everything else is again as it was on the day of the backup. So before you let
others in:

- Look through the people and admins in `/admin`. Whoever you removed or switched
  off since then is back.
- Tell people that their password, passkeys, codes and email address from that day
  count again. Whoever changed one because somebody else could use it must change
  it again.
- Things that people deleted since then are back on the server. So are library
  items that you took down or their creators withdrew.

## Update

Make a [backup](#back-up) first, because there is no way back to an older version
without one. Then:

- **Arcane:** open the project, press Redeploy, and switch on "Pull latest images
  for this redeploy". Arcane also lists it under Updates when there is a new version.
- **Portainer:** open the stack, choose Editor, Update the stack, and switch on
  "Re-pull image and redeploy".
- **Dockge:** open the stack and press Update.

Then reload the page in every browser that has it open. If the terms have changed since,
everybody is asked once to agree, admins too.

To stay on one version, give it in `INNKEEPER_VERSION`, such as `0.1.0`. As long as it
is there, you get no newer one: to update, change the number first.

Now and then, compare your file with the newest [compose.yaml](../compose.yaml),
because settings are added.

## Somebody forgot their password

With [email](#send-email), they press "I forgot my password" where they sign in.
Without it, you make the link for them:

1. In `/admin`, open People and press Manage beside their name.
2. Under "Forgot their password?", make the link. It works once, for a day.
3. Send it in a way that only they can read, because whoever has it gets into the
   account. Be sure that it is them who asks.

Whoever signs in with codes from an authenticator app is asked for one after the link as
well. If they lost that app too, take the codes away first, on the same page.

**The link opens the account, not the stories.** For those they need a passkey, their
recovery code or the password from before. Nobody can open them without one of these,
and neither can you.

## An admin cannot get in any more

An admin who lost the authenticator or the password needs a new account, and only
whoever runs the server can allow one:

1. Add the [setting](#settings) `INNKEEPER_ADMIN_CODE` with a new word of your own, such
   as `INNKEEPER_ADMIN_CODE=lantern-2`. Then press Redeploy in Arcane, Update the stack
   in Portainer or Deploy in Dockge. A plain restart does not read new settings. A
   compose file from before this setting needs its line from the newest
   [compose.yaml](../compose.yaml) first.
2. Look into the log. It shows one link, which works once and for a day. Open it and
   make the new admin account.
3. Remove the lost account in `/admin` under Admins.
4. Take the setting out again. The same word never makes a second link, so for another
   one write another word.

Until the link is opened, whoever can read the log can use it, so open it right away.
Every admin sees a notice that a link was made. Nobody's account changes by it.

## With commands

Everything above also works without such a program. Put `compose.yaml` into a folder
of its own, give the settings in a file named `.env` beside it, one
`NAME=value` on each line, and run `docker compose up -d` there. After a change, run
it again.

| What | Command |
|---|---|
| Update | `docker compose pull && docker compose up -d` |
| See the log | `docker compose logs innkeeper` |
| A new way in for an admin who lost the authenticator | `docker compose exec innkeeper innkeeper admin-code` |

The last one also works [without a command](#an-admin-cannot-get-in-any-more).

Never add `-v` to `docker compose down`. It deletes everything.

**Build the image yourself.** This takes 5 to 20 minutes:

```
git clone https://github.com/keyxmakerx/InnKeeper.git innkeeper
cd innkeeper
docker compose -f compose.yaml -f compose.build.yaml up -d --build
```

### Backups with commands

These are not locked with a restore code, and there are two things to save, **in two
different places**. Whoever has both can read the keys of the AI services you offer
and has an easier time guessing passwords.

1. The server secret, once. It never changes, and without it nobody can sign in
   with a password:

   ```
   docker compose cp innkeeper:/secret/server.secret ~/server.secret
   ```

2. The database, regularly. The server keeps running. `umask 077` keeps other
   people on this machine from reading the file:

   ```
   umask 077
   docker compose exec -T innkeeper innkeeper backup - > ~/innkeeper-backup.db
   ```

   Wait for "the backup is complete". Without that line the file is of no use.

Do not copy the database file itself while the server runs. The copy can be
broken without a sign of it.

To bring them back on a new machine, before the first `docker compose up`:

```
docker compose run --rm -T innkeeper restore-secret - < ~/server.secret
docker compose run --rm -T innkeeper restore - < ~/innkeeper-backup.db
docker compose up -d
```

On the machine where InnKeeper already runs, the secret is there. This deletes
what is there now and puts the backup in its place:

```
docker compose down
docker compose run --rm -T innkeeper restore - --replace < ~/innkeeper-backup.db
docker compose up -d
```

## If something does not work

The container's log says what went wrong. It never holds anything people write. If it
does not even start, Arcane says "failed" in a corner: press View beside it.

| What you see | Why |
|---|---|
| The server does not start and names a setting | The value is not right. The line in the log says what it should look like |
| The setup code is not taken | It is the one in `INNKEEPER_SETUP_CODE`. If that is empty, it is the newest one in the log, because every start makes another |
| The page says that it needs https | You opened it by its number or without a proxy. Use the name your proxy has for it |
| Pages open, but signing in or saving fails with "forbidden" | The address in your browser is not the one where you did the setup, or not exactly the one in `INNKEEPER_ORIGIN`. For `/admin` with an address of its own, the same goes for `INNKEEPER_ADMIN_ORIGIN` |
| `/admin` shows "not found" | It has an address of its own in `INNKEEPER_ADMIN_ORIGIN`. Send that address to port 8081 |
| It does not start because a port is taken | Give another one as `INNKEEPER_PORT`, such as `8090`, and send your proxy there |
| "unknown gateway mode isolated" | Docker is older than version 28. Update it. If you cannot, add the [setting](#settings) `INNKEEPER_HELPER_GATEWAY=nat`. A helper that is broken into could then reach other programs on this machine, but the scene director and the voices still not the internet. With Docker 26 and older that is always so |
| "Pool overlaps with other one on this address space" | Another InnKeeper on this machine, or something else, uses the same addresses. Add the [setting](#settings) `INNKEEPER_HELPER_RANGE=10.214` |
| "Bad gateway" from your proxy | The proxy cannot reach InnKeeper. In a container, it needs a [shared network](#a-proxy-in-a-container) |
| It starts again by itself while many people are busy | It reached its limit of 1.5 GB of memory. Give it more with `INNKEEPER_MEMORY`, such as `3g` |
| Pictures or a backup cannot be uploaded | nginx needs `client_max_body_size 80m;` |
| "The server secret and the database do not belong together" | The storage named `secret` or the one named `data` comes from another installation. Bring back a backup, or the secret that was saved with this database |

## Licence

InnKeeper is under the GNU Affero General Public License, version 3 only. The
image has its text in `/usr/share/doc/innkeeper/LICENSE`, and beside it, in
`licences.txt`, the licences of everything built into it.

Running InnKeeper as it is asks nothing of you: the pages already link to its
source code. If you change it and let others use it, the link must lead to the
source of your version. Build your image with that address:

```
docker build --build-arg INNKEEPER_SOURCE=https://code.example/my-innkeeper .
```

Three optional parts are separate programs. None is in InnKeeper's image, and each is
downloaded only if you switch it on:

- The scene director runs llama.cpp (MIT) with the model d1-2B by Liquid AI. The
  model's licence, the LFM Open License 1.0, is not open source. A company that
  earns 10 million dollars or more a year may not use it commercially.
- Maple's helper, Maple Proxy, is under the MIT licence.
- The voices are a program of ours under the same licence as InnKeeper, with parts under
  the GPL (espeak-ng) and the LGPL (LAME). Their licences are in the image, in
  `/usr/share/doc/innkeeper-voice/licences.txt`. The voices themselves, Kokoro 82M, are
  under the Apache License 2.0.
