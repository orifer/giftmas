# 🎁 Giftmas

**A festive, self-hosted gift coordinator for families.** Everyone keeps a wishlist, suggests secret ideas for the others and claims what they'll buy, and nobody ever finds out what's coming their way.

Mobile first, with no app to install and no accounts to create: each family member picks their ornament and types a password. The interface is in Spanish.

![Giftmas screenshots: choosing who you are, a person's gifts, co-gifting and the end of season screen](docs/screenshots.jpg)

## Features

**For the family**
- **Floating ornaments to log in.** Family members appear as Christmas ornaments with their photos; tap yours and type your password.
- **Gifts that burst out of people.** Pick someone and their presents fly out of their ornament. Open one to unwrap it and see the photo, link, colour, size, price and notes.
- **Claim and track.** "¡Yo lo regalo!" reserves a gift, then track it from *reservado* → *comprado* → *envuelto*. One claimer per gift, enforced on the server.
- **Co-gifting.** "¡Me apunto a medias!" lets others chip in on a claimed gift, with each person's share shown. If the organiser drops out, the next helper takes over.
- **Wishlist and secret ideas.** Add wishes to your own list ("Mi carta"), or suggest ideas for someone else that they will never see.
- **Personal shopping list** with your approximate share of the total.
- **Link autofill.** Paste a shop link and the title, image and price are filled in from the page.
- **Little delights.** "¡Nuevo!" badges for ideas added since your last visit, emoji placeholders guessed from the gift name, a countdown to the big day, and Santa's sleigh flying by (tap the moon).
- **End of season.** After the closing date the app becomes one giant wrapped gift: "¡Hasta el año que viene!". Nothing can be changed, and lists stay saved for next year.
- **Installable.** Add it to your phone's home screen and it opens like an app. Shared links show a preview card.

**For the admin (`/admin`)**
- **Family members:** add them with photos, colours and emoji, and reorder them.
- **Passwords:** easy-to-type passwords are generated for you, can be printed as cut-out gift tags, and can be regenerated at any time (which logs that person out).
- **Season settings:** the celebration's name, date and closing day, and a button to open next year's season.
- **Sharing:** copy the family link or send it by WhatsApp.
- **No spoilers:** the admin area never shows gift details, so the admin can be a family member too.

## Privacy model

Privacy is enforced by the server, not just hidden in the interface.

| Who | Can see |
| --- | --- |
| The recipient | Only their own wishes. Never who claimed them, their status, co-gifters or secret ideas. Hidden gifts return `404`. |
| Other family members | All wishes and secret ideas for that person, who claimed each one, its status and co-gifters. |
| Admin | Members, photos and overall totals. No gift details. |

- **If a recipient removes a wish that was already claimed,** it disappears for them but stays visible to the buyer, so nobody is left with a gift for something that's gone.
- **Accounts:** passwords are hashed with scrypt, logins are rate-limited per member and per connection, and sessions are signed `HttpOnly`/`SameSite` cookies.
- **Requests:** requests from other origins are rejected, and gift photos need a session to load.
- **Link autofill** refuses private and local network addresses.

## Quick start

You need Docker. The image is published to the GitHub Container Registry as `ghcr.io/orifer/giftmas`.

```bash
mkdir giftmas && cd giftmas
```
```bash
curl -fsSLO https://raw.githubusercontent.com/orifer/giftmas/main/docker-compose.yml
```
```bash
curl -fsSL https://raw.githubusercontent.com/orifer/giftmas/main/.env.example -o .env
```

Edit `.env` and set at least `ADMIN_PASSWORD`, then start it:

```bash
docker compose up -d
```

Open `http://localhost:3000/admin`, log in with your admin password and add your family. Each person's password is shown once: hand it over in person, print the gift tags, or send it privately.

**Without Compose:**

```bash
docker run -d --name giftmas --restart unless-stopped -p 3000:3000 -e ADMIN_PASSWORD='change-me-to-something-long' -v "$PWD/data:/data" ghcr.io/orifer/giftmas:latest
```

> **Always mount `/data`.** It holds the database and every photo. Without a host folder or a named volume there, recreating or updating the container starts with an empty family. Giftmas logs a warning and shows a banner in `/admin` when this is the case.

## Configuration

All settings are environment variables (in `.env` when using Compose).

| Variable | Default | Description |
| --- | --- | --- |
| `ADMIN_PASSWORD` | *(required)* | Password for `/admin`. At least 8 characters. |
| `APP_TIMEZONE` | `Europe/Madrid` | IANA time zone for the countdown and the season's closing day. |
| `PUID` / `PGID` | `1000` / `1000` | User and group that own the data folder on the host. The container fixes ownership on start and then runs as this user. |
| `SESSION_SECRET` | *(generated)* | Secret for signing login cookies. If empty, one is generated and stored in the data folder. |
| `PORT` | `3000` | Port the server listens on inside the container. |
| `GIFTMAS_PORT` | `3000` | *(Compose only)* Host port to publish. |
| `GIFTMAS_TAG` | `latest` | *(Compose only)* Image tag to run. Use a commit SHA to pin or roll back. |

The family name, celebration name, date and closing day are set in `/admin`, not in the environment.

## Data and backups

Everything lives in the folder mounted at `/data`:

```text
data/
├── giftmas.db        SQLite database (plus -wal / -shm files while running)
├── .session-secret   generated cookie secret (if SESSION_SECRET is empty)
└── uploads/          member avatars and gift photos
```

To back it up, copy the whole folder, ideally while the container is stopped. To restore, put it back and start the container.

## Updating

Every merge to `main` is tested and published as `ghcr.io/orifer/giftmas:latest` and `ghcr.io/orifer/giftmas:<commit-sha>`.

- **Compose:**
  ```bash
  docker compose pull && docker compose up -d
  ```
- **Automatically:** use your platform's container updater, or schedule [`scripts/update.sh`](scripts/update.sh) with cron. It pulls the image and restarts the container only when the image changed.
- **Roll back:** set `GIFTMAS_TAG` to an earlier commit SHA and run `docker compose up -d`.

The database schema is created and upgraded automatically on start.

## Exposing it to your family

Giftmas listens on plain HTTP. To reach it from outside your network, put it behind HTTPS with any reverse proxy or tunnel, such as Caddy, Nginx, Traefik or Cloudflare Tunnel.

- **Headers:** forward the original `Host` (or `X-Forwarded-Host`) and `X-Forwarded-Proto` headers. Giftmas uses them for secure cookies, its cross-origin check and link previews.
- **Health check:** `GET /healthz` is available for your proxy or orchestrator. The image includes a Docker `HEALTHCHECK`.
- **Search engines:** pages are marked `noindex`.

## Platform templates

Ready-made templates for specific platforms live in [`deploy/`](deploy):

- [`deploy/unraid/giftmas.xml`](deploy/unraid/giftmas.xml): Unraid Docker template.

## Development

Requires Node.js 22.13 or newer. Giftmas uses the built-in `node:sqlite`, so there are no native dependencies and no build step.

```bash
npm install
```
```bash
ADMIN_PASSWORD=dev-admin-password DATA_DIR=./data npm run dev
```

Open http://localhost:3000 and http://localhost:3000/admin.

```bash
npm test
```

The tests start a real server on a temporary database and check the privacy, claiming, co-gifting, season and security rules end to end. CI also builds the Docker image and checks that it starts.

### Project structure

```text
server/
  index.js      HTTP API, privacy rules (giftView / visibleTo), static files
  db.js         SQLite schema and settings
  auth.js       password hashing, signed sessions, rate limiting
  preview.js    link autofill with private-network protection
  storage.js    detects whether /data is persistent
public/
  index.html    family app shell
  js/app.js     screens, routing, gift flows
  js/fx.js      sky, snow, sparkles, confetti and the sleigh
  js/admin.js   admin area
  css/          styles
deploy/         Docker entrypoint and platform templates
tests/          end-to-end API tests
```

### Tech stack

- **Server:** Node.js, Express and SQLite (`node:sqlite`) in a single small Alpine container.
- **Front end:** vanilla JavaScript with no framework and no build step. It uses CSS animations, the Web Animations API and two canvases: one for the starry, snowy sky and one for sparkles and confetti.
- **Accessibility:** it respects `prefers-reduced-motion` and supports keyboard navigation in dialogs.

## Contributing

Issues and pull requests are welcome. Please keep the interface copy in Spanish and the code, comments and docs in English. Never weaken the privacy rules: a recipient must not receive claim information or secret ideas.

## License

[MIT](LICENSE)
