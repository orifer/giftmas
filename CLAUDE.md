# Giftmas — working notes

- UI copy is Spanish; code, comments and docs are English.
- Privacy is enforced server-side in `giftView()` / `visibleTo()` in `server/index.js`. A recipient must never receive claim info or secret ideas. Keep it that way in any change.
- Workflow: create a short, descriptive branch per change (e.g. `feature/gift-comments`, `fix/login-shake`), open a PR into `main`, and merge once CI passes.
- Testing: keep it proportionate. Run `npm test` (API/privacy rules) and, for visual changes, a quick phone-width check. Don't build large test suites.
- Deploy: merging to `main` publishes `ghcr.io/orifer/giftmas:latest` via the `image` job in `.github/workflows/ci.yml`; servers pull it (platform updater, or `scripts/update.sh` for compose installs). Keep `README.md` platform-neutral; platform templates live under `deploy/`.
