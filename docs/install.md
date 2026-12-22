# Installing InnKeeper

For the person who runs the server. You need a Linux machine with
[Docker](https://docs.docker.com/engine/install/) and about 1 GB of free memory,
a name such as `inn.example` that leads to your home, and a reverse proxy that
gives it https. Without https, browsers switch off the encryption InnKeeper
depends on, so it works only at `localhost`.

Below, `inn.example` stands for your own name.

1. [First start](#first-start)
2. [Your reverse proxy](#your-reverse-proxy)
3. [Limit password guessing](#limit-password-guessing)
4. [Connect an AI](#connect-an-ai)
5. [Back up](#back-up)
6. [Update](#update)
7. [If something does not work](#if-something-does-not-work)

## First start

1. Get the files:

   ```
   git clone https://github.com/keyxmakerx/InnKeeper.git innkeeper
   cd innkeeper
   ```

2. In that folder, make a file named `.env` with your address in it:

   ```
   INNKEEPER_ORIGIN=https://inn.example
   ```

3. Start it:

   ```
   docker compose up -d
   ```

   The first start downloads the ready image. If there is none yet, Docker
   builds it, which takes 5 to 20 minutes.

4. [Set up your proxy](#your-reverse-proxy), so that the address works.

5. Ask for the link that makes you the admin, and open it. It works once, for a
   day. Every restart makes a new one until there is an admin.

   ```
   docker compose logs innkeeper | grep setup=
   ```

You need an authenticator app on your phone for the admin account. In `/admin`
you then invite people and connect an AI. **Your admin account cannot play.** To
play, invite yourself and make an ordinary account.

If you ever lose the authenticator, this makes a new link:
`docker compose exec innkeeper innkeeper admin-code`

## Your reverse proxy

InnKeeper answers at two ports of this machine:

| Port | What |
|---|---|
| 8080 | The app. `/admin` is answered with "not found" here |
| 8081 | Only `/admin` |

So your proxy sends `/admin` to 8081 and everything else to 8080. If you leave
out the rule for `/admin`, the app works and the admin pages cannot be reached
from outside.

**Two things matter for safety:**

- The proxy must not change or remove InnKeeper's security headers, or add
  scripts to its pages. Switch off "page optimizing" and the like at services
  such as Cloudflare. [Check it](#check-the-headers) once.
- The proxy must let uploads of up to 80 MB through. Only nginx needs to be told.

### Safer: a name of its own for /admin

With `/admin` at the same address, a flaw in the app could reach an admin who is
signed in. A second name keeps them apart, and lets you open that name only at
home. Add it to `.env`:

```
INNKEEPER_ADMIN_ORIGIN=https://inn-admin.example
```

Then send all of `inn-admin.example` to port 8081, and all of `inn.example` to
port 8080. The examples show the way with one name.

### A proxy on the same machine

Caddy, in the `Caddyfile`:

```
inn.example {
	handle /admin* {
		reverse_proxy 127.0.0.1:8081
	}
	handle {
		reverse_proxy 127.0.0.1:8080
	}
}
```

nginx, inside the `server` block that has your certificate:

```
client_max_body_size 80m;
proxy_set_header Host $host;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;

location /admin {
    proxy_pass http://127.0.0.1:8081;
}
location / {
    proxy_pass http://127.0.0.1:8080;
}
```

### A proxy in a container

A container cannot reach `127.0.0.1` of the machine, so InnKeeper joins the
proxy's network. Find that network's name with `docker network ls`. Then make a
file named `compose.override.yaml` beside `compose.yaml`, here for a network
named `proxy`, and run `docker compose up -d` again:

```yaml
services:
  innkeeper:
    networks: [default, proxy]
networks:
  proxy:
    external: true
```

If your `.env` has a line `COMPOSE_FILE`, add `:compose.override.yaml` to it.

**Nginx Proxy Manager.** Its network is often named `npm_default`. Add a proxy
host:

- Details: your domain name, scheme `http`, forward host `innkeeper`, port
  `8080`.
- Custom locations: location `/admin`, scheme `http`, forward host `innkeeper`,
  port `8081`.
- SSL: ask for a certificate, and switch on "Force SSL".

**Traefik.** Add labels to the same `compose.override.yaml`. `websecure` and
`letsencrypt` stand for the names in your own Traefik settings:

```yaml
services:
  innkeeper:
    networks: [default, proxy]
    labels:
      traefik.enable: "true"
      traefik.docker.network: proxy
      traefik.http.routers.inn.rule: Host(`inn.example`)
      traefik.http.routers.inn.entrypoints: websecure
      traefik.http.routers.inn.tls.certresolver: letsencrypt
      traefik.http.routers.inn.service: inn
      traefik.http.services.inn.loadbalancer.server.port: "8080"
      traefik.http.routers.inn-admin.rule: Host(`inn.example`) && PathPrefix(`/admin`)
      traefik.http.routers.inn-admin.entrypoints: websecure
      traefik.http.routers.inn-admin.tls.certresolver: letsencrypt
      traefik.http.routers.inn-admin.service: inn-admin
      traefik.http.services.inn-admin.loadbalancer.server.port: "8081"
networks:
  proxy:
    external: true
```

Caddy and nginx in a container work as above, with `innkeeper:8080` and
`innkeeper:8081` in place of the addresses.

### A proxy on another machine

Give this machine's address in your home network in `.env`, and use it in the
proxy in place of `127.0.0.1`:

```
INNKEEPER_LISTEN=192.168.1.20
```

The way between the two machines is then not encrypted. Do this only in a
network where you trust every device. Everybody in it can reach both ports,
`/admin` too, and `ufw` does not change that, because Docker opens its ports
past it.

### Check the headers

```
curl -sI https://inn.example | grep -iE 'content-security|cross-origin-opener'
```

This must show two lines, `content-security-policy: default-src 'none'; …` and
`cross-origin-opener-policy: same-origin`.

## Limit password guessing

InnKeeper always slows down guessing at one account. To also stop one visitor
who tries many accounts, it has to know who is who, and only your proxy can tell
it. Until you name the proxy, that second limit is off. In `.env`:

| Your proxy | Line |
|---|---|
| On the same machine | `INNKEEPER_TRUSTED_PROXY=172.16.0.0/12` |
| In a container | The range of the proxy's network, from `docker network inspect proxy \| grep Subnet` |
| On another machine | That machine's address, such as `INNKEEPER_TRUSTED_PROXY=192.168.1.5` |

Then run `docker compose up -d`. Name no more than this: whatever is in that
range can pretend to be any visitor. A wrong value is worse than none, because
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
| OpenAI, Anthropic, Gemini, OpenRouter, xAI, RedPill, NanoGPT, Featherless, Arli AI, Infermatic | Works everywhere | Works everywhere, also on phones |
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

**An AI program in a container** joins a network with InnKeeper, the same way as
a [proxy in a container](#a-proxy-in-a-container).

### The scene director

A small AI that only chooses, for example who speaks next. It is optional and
runs on this machine, on the processor or on a graphics chip. It needs Docker 28
or newer (`docker version` shows yours), 3 GB of free memory and 1 GB of disk.
InnKeeper without it runs on older versions too. Add two lines to `.env` and run
`docker compose up -d`:

```
COMPOSE_FILE=compose.yaml:compose.director.yaml
COMPOSE_PROFILES=scene-director
```

The first line names every file Docker should read. If you have a
`compose.override.yaml`, add `:compose.override.yaml` to its end. The second says
which kind to run. How to use a graphics chip, and what to do without internet
access, stands at the top of `compose.director.yaml` and beside the model there.

## Back up

There are two things to save, **in two different places**. Whoever has both can
read the keys of the AI services you offer and has an easier time guessing
passwords.

What people wrote stays locked in a backup. It does show who has an account, with
the email address, when and how much each person stores, and how much they use
the AI. Keep it as safe as the server itself. A new password does not protect
older backups: they still open with the old one.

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

To do it every night, put this into a file, make it executable, and call it from
`crontab -e` with `30 3 * * * /home/you/innkeeper-backup.sh`. It keeps 14 days:

```
#!/bin/sh
set -eu
umask 077
cd /home/you/innkeeper
mkdir -p backups
new=backups/$(date +%F).db
docker compose exec -T innkeeper innkeeper backup - > "$new.part"
mv "$new.part" "$new"
find backups -name '*.db' -mtime +14 -delete
```

Then copy the folder `backups` to another machine with whatever you use for that.
A deleted chat stays in older backups until they are deleted too.

### Bring a backup back

On a new machine, do steps 1 and 2 of [First start](#first-start), and then this
**in place of** step 3, with the two files in your home folder:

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

Everybody has to sign in again. Open invites, emailed links and links to shared
stories stop working. Browsers that have newer things than the backup notice it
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

Never add `-v` to `docker compose down`. It deletes everything.

## Update

Make a [backup](#back-up) first, because there is no way back to an older version
without one.

```
git pull
docker compose pull
docker compose up -d
```

If you build the image yourself, the last two lines become
`docker compose up -d --build`. To stay on one version, put
`INNKEEPER_VERSION=0.1.0` into `.env`.

## If something does not work

`docker compose logs innkeeper` shows what the server says. The log never holds
anything people write.

| What you see | Why |
|---|---|
| The server does not start and names a setting | The value in `.env` is not right. The line says what it should look like |
| Pages open, but signing in or saving fails with "forbidden" | `INNKEEPER_ORIGIN` is not exactly what stands in your browser's address bar. For `/admin` with a name of its own, the same goes for `INNKEEPER_ADMIN_ORIGIN` |
| `/admin` shows "not found" | The proxy sends it to 8080. It must go to 8081 |
| "Bad gateway" from your proxy | The proxy cannot reach InnKeeper. In a container, it needs a [shared network](#a-proxy-in-a-container) |
| Pictures cannot be uploaded | nginx needs `client_max_body_size 80m;` |
| "The server secret and the database do not belong together" | One of the two comes from another installation. Bring back the secret that was saved with this database |

Settings that are not named above: `INNKEEPER_USER_STORAGE_MB`, how much each
person may store (2048 if you say nothing).
