---
name: deploy-sites
description: Deploy (update/redeploy) ANY of the ~20 KVL websites on the Hostinger VPS — CRM, kvlbusinesssolutions.com, aapkaplot, 8rupiya, vidyt, restro, balratnoil, bodytracker, gravitypro, naazcreation, kamaralam, school, kvltrack, salesos, growthos, superai, aicoach, crmce, ai (piyu), kvl-hosting — safely, one site at a time, with the Mac standby kept in step. Use for "X deploy karo", "sab sites deploy karo", "live update karo".
---

# Deploy any KVL website (VPS + Mac standby)

Every site runs on the **Hostinger VPS** (`ssh hostinger`, root) and has a **Mac copy** behind the same Cloudflare
tunnel that serves when the VPS is down. **The VPS is the source of truth: deploy there, the Mac follows by itself.**
Reply to the user in Hinglish (Roman script). Facts below were verified on 2026-11-30 — re-check anything that looks
off (`pm2 jlist`, `docker ps`, `/etc/cloudflared/*.yml`) before acting.

## Hard rules

1. **One site at a time.** Never touch another site's directory, PM2 process, container, nginx file or tunnel.
2. **Look before you change.** In the site dir run `git status --short | wc -l` first. Many live dirs have
   **uncommitted live edits** (kvl 162, Growth-OS 457, 8rupiya 117, aapkaplot 34…). In a dirty dir NEVER
   `git pull`/`reset`/`checkout` blindly — ask the user, or edit in place after backing the files up
   (`cp -a <file> /root/<site>-backup-$(date +%Y%m%d-%H%M%S)/`). Never commit those edits unless the user asks.
3. **Backup first**: copy `.env*` and any file you replace to `/root/<site>-backup-<timestamp>/`. DBs are dumped daily
   to the Mac (`kvl-backup`); for a schema change take a fresh dump first: `/usr/local/bin/kvl-dump.sh dump <target> > /root/<site>-predeploy.dump`
   (`kvl-dump.sh list` shows targets).
4. **Build before restart**, and restart only that site's processes. A failed build = stop, report, leave the old
   version running.
5. **Verify** after every deploy: local health URL on the VPS **and** the public URL (expect 200). Report what you ran,
   the result and anything not verified. Never claim "live" without the check.
6. **Commit/push** only when the user asked (CLAUDE.md). End commit messages with the Co-Authored-By line.
7. **Secrets**: never print `.env` values; mask connection strings (`sed -E 's#//[^@]*@#//***@#'`).

## Generic recipes (VPS)

```bash
# Next.js / Node on PM2
cd <dir> && git status --short | wc -l            # 0 → safe to pull
git pull --ff-only && npm ci                      # npm ci only if package-lock.json changed
npm run build && pm2 restart <pm2-name...> --update-env
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:<port><health>

# Docker compose app
cd <compose dir> && git pull --ff-only            # if it is a git checkout and clean
docker compose build <service> && docker compose up -d <service>      # code change
docker compose up -d --no-build <service>          # .env change only (env_file is read at container create)

# Python (uvicorn under PM2 / systemd)
venv/bin/pip install -r requirements.txt && pm2 restart <name>   # or: systemctl restart <unit>
```
Find a site's health port from its tunnel: `grep -A1 '<hostname>' /etc/cloudflared/kvl-*.yml /etc/cloudflared/config.yml`.

## Site table

| Site (domain) | VPS dir | Runs as | Build / deploy | Health (VPS local) | Mac copy |
|---|---|---|---|---|---|
| **crm. / maxness.** (CRM) | /var/www/kvl-crm | PM2 `kvl-crm` :3105 | **Use `~/KVL-Sites/bin/kvl-crm-deploy.sh` on the Mac** (deploys VPS + mirrors Mac; if the VPS is down it builds on the Mac). See the `deploy` skill. | /api/health → `dbOk:true` | mirror (instant via script) |
| CRM WhatsApp lines | /var/www/kvl-crm/whatsapp-qr | PM2 `kvl-whatsapp-qr`, `-2`, `-3` (:4002-4004) | `git pull` then restart ONLY the changed line(s); line 1 = 9942000413 (sends), line 3 = 7488937465 (receive-only, never send) | `/status` with Bearer | Mac failover `kvl-crm-failover` |
| **kvlbusinesssolutions.com** (+www, site-check) | /var/www/kvl/next-app | PM2 `kvl-business` :3003 | **162 uncommitted live edits — edit in place, back files up, don't commit.** `npm run build && pm2 restart kvl-business` | /contact | `kvlbusiness-sync.sh` (5 min) |
| aapkaplot.com | /var/www/aapkaplot | PM2 `aapkaplot` :3001 (+ docker `aapkaplot-pg`, redis) | dirty (34) → check first; `npm run build && pm2 restart aapkaplot` | / | mirror + standby `aapkaplot-8rupiya` |
| 8rupiya.in | /var/www/8rupiya (DB in /var/www/8rupia docker) | PM2 `8rupiya` :3002 | dirty (117); `npm run build && pm2 restart 8rupiya` | / | mirror + standby |
| vidyt.com | /var/www/vidyt | PM2 `vidyt` :3000, `ai-worker`, `tracking-worker`, `viral-ai-python` :8010 | `NODE_OPTIONS=--max_old_space_size=8192 npm run build && pm2 restart vidyt ai-worker tracking-worker` | :3000 / | mirror + standby |
| restro.kvlbusinesssolutions.com | /var/www/restro (branch **master**) | PM2 `restro-frontend` :3005, `restro-backend` :5000 | `npm run build --workspace=frontend && pm2 restart restro-frontend restro-backend` | /, :5000/api/health | mirror |
| balratnoil.in | /var/www/balratnoil | PM2 `balratnoil` :3007 | clean git; `git pull --ff-only && npm run build && pm2 restart balratnoil` | / | mirror |
| bodytracker.kvlbusinesssolutions.com | /var/www/body-tracker (no git) | PM2 `body-tracker` (standalone) :3045 | `npm run build && pm2 restart body-tracker`; schema: `npx prisma db push` (reads .env.local). `.next/standalone/.env.local` is a copy — keep in sync | /api/v1/health/ready | mirror |
| gravitypro.kvlbusinesssolutions.com | /var/www/gravitypro (branch **shivam-repo**) | docker `gravitypro-backend-1` :8002; PM2 `gravity-web` :3022 (`landing-react`), `gravity-api` | backend: `docker compose build backend && docker compose up -d backend`; migrations: `docker compose exec -T backend npm run migrate` | :8002/health, :3022 / | mirror |
| naazcreation.kvlbusinesssolutions.com | /var/www/naaz-creation | PM2 `naaz-creation` :3210 (SQLite `data/karigar.db`) | `npm run build && pm2 restart naaz-creation` | / | standby (Mac rebuilds on code change) |
| kamaralam.kvlbusinesssolutions.com | /var/www/kamaralam | **nginx static** :3111 (no build) | edit files in place (back up first) | :3111 / | sync |
| school.kvlbusinesssolutions.com | /var/www/kvlschool (turbo monorepo) | PM2 `kvl-web` 3200, `kvl-admin` 3201, `kvl-student` 3202, `kvl-parent` 3203, `kvl-teacher` 3204, `kvl-api`; docker `kvl-postgres`, `kvl-mongodb` | `npm run build` (turbo) then restart only the changed apps | proxy :13210 / | standby |
| kvltrack.kvlbusinesssolutions.com (+ gravity site) | /var/www/kvltrack (docker), /var/www/gravity (PM2 `gravity-frontend` 3010, `gravity-backend` 8001) | docker `kvltrack-frontend/backend` | `docker compose build && docker compose up -d` | :13020 / | standby |
| salesos.kvlbusinesssolutions.com | /srv/salesos (no git) | docker `salesos-web/api/worker/postgres/minio/redis` | `docker compose build <svc> && docker compose up -d <svc>` | :13100/api/v1/health | standby (image-mirror) |
| growthos.kvlbusinesssolutions.com | /root/apps/Growth-OS (457 dirty) | docker `growth-os-app-1` (+ postgres, redis) | `docker compose build app && docker compose up -d app` | :3030/api/health | standby |
| superai.kvlbusinesssolutions.com | /opt/kvl-super-ai-chatbot (compose in `deploy/`) | docker frontend/backend/nginx/postgres/redis | in `deploy/`: `docker compose build <svc> && docker compose up -d <svc>` | :18080/health | standby (image-mirror) |
| aicoach.kvlbusinesssolutions.com | /opt/coacheasily-bot/chatbot | PM2 `coacheasily-bot` :8787 (SQLite `data/chatbot.db`) | `npm ci` if lock changed, `pm2 restart coacheasily-bot` | / | standby |
| crmce.kvlbusinesssolutions.com | /opt/crmce/app (no git) | systemd `crmce` :8095 | edit in place, `systemctl restart crmce` | / | standby |
| ai.kvlbusinesssolutions.com | /opt/piyu (no git) | systemd `piyu` :8090 | edit in place, `systemctl restart piyu` | / | standby |
| kvl-hosting / panel | /var/www/kvl-hosting | PM2 `kvl-hosting-router` :3400 | edit in place, `pm2 restart kvl-hosting-router` | /__kvl_health | `kvl-hosting-sync` |
| kvl-app / kvl-tech | /opt/kvl-app | PM2 `kvl-tech` | `npm run build` (prisma generate + next build), `pm2 restart kvl-tech` | — | — |

Databases: CRM / body-tracker / gravitypro use **Neon (free)**; kvlbusinesssolutions + restro use **MongoDB Atlas**;
the rest use Docker Postgres/Mongo or SQLite on the VPS. A Neon "exceeded the quota" error takes the site down on BOTH
servers — that is not a deploy problem (see memory `live-db-access`).

## After deploying — the Mac standby

- **mirror** sites (CRM, restro, body-tracker, aapkaplot, 8rupiya, vidyt, balratnoil, gravitypro): the Mac copies the
  VPS **build** within ~5 min (`<site>-sync` → `~/KVL-Sites/bin/site-mirror.sh`). Until then half the visitors may get
  the old build (chunk 404 → one auto-reload). The Mac never builds these (except CRM emergency mode).
- **standby** sites: `standby-controller.sh` pulls code every 5 min and rebuilds on the Mac when it changed. Check
  `~/.pm2/logs/<name>-standby-out.log` for `build failed` / `code sync failed`.
- Check the Mac: `tail ~/.pm2/logs/<site>-sync-out.log` and its local port (`curl http://127.0.0.1:<mac port>`). Mac ports
  are in `~/KVL-Sites/ecosystem.config.js` and `~/KVL-Sites/standby/<name>.conf`.
- New Mac processes must also be added to `~/KVL-Sites/ecosystem.config.js` — the Mac restores ONLY that file at boot
  (launchd `com.kvl.sites.pm2` → `pm2-runtime`), not `pm2 save`.

## "Deploy all sites"

Go through the table one row at a time: status → backup → build → restart → verify (VPS + public) → next. Stop at
the first failure and report; don't continue blindly. Finish with a table: site · what changed · build · VPS health ·
public status · Mac sync status · not verified.
