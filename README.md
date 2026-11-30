# 🎁 Giftmas

A festive, private web app for coordinating Christmas gifts within the family, without spoiling any surprises.
The interface is in Spanish and built for phones first.

- **¿Quién eres?** Family members appear as floating Christmas ornaments with their photos. Tap yours and type your password.
- **Elige a alguien.** The others float around you. Tap one: their ornament flies up and their presents burst out of it.
- **Reserva un regalo.** Open a present (it unwraps), tap **¡Yo lo regalo!** and track it: reservado → comprado → envuelto.
- **Mi carta.** Your own wishlist. You add wishes, but you never see who claimed them, or whether anyone did.
- **Ideas secretas.** Anyone can add a gift idea for someone else. The recipient never sees it.
- **¡Me apunto a medias!** Chip in on a gift someone else already claimed. Everyone sees who is in and what each share costs. If the organiser drops out, the next helper takes over.
- **Mis compras.** Your personal shopping list with your approximate share.
- **¡Nuevo!** badges on ideas added since your last visit, and a "✨ novedades" chip on that person's ornament.
- Gifts without a photo get an emoji guessed from their name (libro 📚, bufanda 🧣, zapatillas 👟…).
- 🛷 Santa's sleigh crosses the sky now and then. Tap the moon to call it.
- **End of season.** After the closing date (30 December by default, editable in `/admin`), the app turns into one giant wrapped gift: "¡Hasta el año que viene!", a countdown to next Christmas, and nothing can be changed. Lists stay saved. Open next year's season with one button in `/admin`.
- **Taller de Santa (`/admin`).** A separate admin login to add family members, upload their photos, generate passwords and set the date. It shows no gift details, so the admin can also be a family member.
  - **🖨️ Imprimir etiquetas regalo** prints each new password on a cut-out gift tag to hand over in person.
  - **Enlace para la familia** copies the link or sends it by WhatsApp. Shared links show a festive preview card.
- **Add to home screen.** On phones it installs like an app, with its own icon.

## Privacy rules (enforced on the server)

| Who | Sees |
| --- | --- |
| The recipient | Only their own wishes. No claims, no status, no secret ideas. Requests for hidden gifts return 404. |
| Everyone else | All wishes and secret ideas for that person, who claimed each one and its status. |
| Admin | Family members, photos, passwords and overall totals. No gift details. |

Other details:
- A gift can only be claimed by one person; the server rejects a second claim.
- If a recipient removes a wish that someone already claimed, it disappears for the recipient but stays for the buyer, marked "Quitado".
- Gift photos require a logged-in session. Avatars are public so the login screen can show them.
- Passwords are hashed with scrypt. Logins are rate-limited per person and per connection. Resetting a password logs that person out everywhere.
- Requests from other websites are rejected (Origin check on top of `SameSite` cookies).

## Run it on Unraid (Docker + Cloudflare Tunnel)

1. **Get the code onto the server** (Unraid terminal):
   ```bash
   cd /mnt/user/appdata && git clone https://github.com/orifer/giftmas.git giftmas-src
   ```
2. **Create the data folder** (the container runs as Unraid's `nobody:users`, 99:100):
   ```bash
   mkdir -p /mnt/user/appdata/giftmas && chown 99:100 /mnt/user/appdata/giftmas
   ```
3. **Configure it:**
   ```bash
   cd /mnt/user/appdata/giftmas-src && cp .env.example .env && nano .env
   ```
   Set `ADMIN_PASSWORD` to something long. `SESSION_SECRET` can stay empty; one is generated and stored in the data folder.
4. **Log in to GitHub's image registry** (once). The image is private like the repo. Create a classic token at GitHub → Settings → Developer settings → Personal access tokens with only the `read:packages` scope, then:
   ```bash
   docker login ghcr.io -u orifer
   ```
   Paste the token as the password. Docker remembers it.
5. **Start it:**
   ```bash
   docker compose up -d
   ```
   The app is now on `http://<unraid-ip>:3000`. If Compose isn't installed, add the "Docker Compose Manager" plugin from Community Applications, or use the `docker run` command below.
6. **Expose it with Cloudflare Tunnel.** In Cloudflare Zero Trust → Networks → Tunnels → your tunnel → *Public Hostname*, add for example `regalos.yourdomain.com` → `HTTP` → `<unraid-ip>:3000`. If `cloudflared` runs as a container on the same Docker network, you can use `http://giftmas:3000` instead.
7. Open `https://regalos.yourdomain.com/admin`, log in with `ADMIN_PASSWORD` and add the family. Each new member's password is shown **once**. Use "Copiar todas" to copy the list and send each person their own password privately.

Without Compose:
```bash
docker run -d --name giftmas --restart unless-stopped --user 99:100 -p 3000:3000 --env-file /mnt/user/appdata/giftmas-src/.env -v /mnt/user/appdata/giftmas:/data ghcr.io/orifer/giftmas:latest
```

### Automatic updates

Every merge to `main` runs the tests and, if they pass, GitHub Actions publishes a new image to `ghcr.io/orifer/giftmas` (tagged `latest` and with the commit SHA). The server pulls it by itself, so nothing on your network has to be reachable from GitHub.

1. Install the **User Scripts** plugin from Community Applications.
2. Add a new script named `giftmas-update` with this content:
   ```bash
   #!/bin/bash
   /mnt/user/appdata/giftmas-src/scripts/update.sh
   ```
3. Set its schedule to **Custom** with `*/10 * * * *` (every 10 minutes).

A merged PR is then live within about 10–15 minutes. The script only restarts the container when the image actually changed, and it logs each update.

**Roll back:** put `GIFTMAS_TAG=<commit sha>` in `.env` (SHAs are on the repo's commit list), then run `docker compose up -d`. Remove the line to follow `latest` again.

**Update right now:**
```bash
/mnt/user/appdata/giftmas-src/scripts/update.sh
```

**Health check:** `GET /healthz` (used by the Docker `HEALTHCHECK`). The container shuts down cleanly on `docker stop`.

**Backup:** everything lives in `/mnt/user/appdata/giftmas` (SQLite database `giftmas.db` and the `uploads/` folder).

## Local development

Requires Node.js 22.13 or newer (it uses the built-in `node:sqlite`, so there are no native dependencies). Run `npm test` for the API and privacy checks.

```bash
npm install
```
```bash
ADMIN_PASSWORD=adminadmin DATA_DIR=./data npm run dev
```

Then open http://localhost:3000 and http://localhost:3000/admin.

## Tech

- Node.js + Express, SQLite via `node:sqlite`, one container, one volume.
- Vanilla JS front end with no build step: CSS animations, the Web Animations API and two canvases (a starry sky with snow that follows your finger or the phone's tilt, plus sparkles and confetti).
- "✨" link autofill reads the shop page's Open Graph tags (title, image, price) on the server and blocks addresses on your home network.
- Respects `prefers-reduced-motion`.
