# Deploying Afterimage

Afterimage is meant to run all the time on a small server or an always-on machine at the agency: it checks the websites on a schedule, asks the agents, and alerts. This guide covers Docker (recommended) and plain Node.

## What you need
- A machine with 2 CPU cores and 4 GB RAM for Afterimage and Chromium, **plus** memory for the local models: about 3 GB for `gemma4:e2b` and about 7 GB for `qwen3.5:9b` (the default judge). On a smaller machine, set `judge: ""` in the settings to judge with rules only (92% instead of 97% on our test set, see DECISIONS.md D9).
- [Ollama](https://ollama.com) on the same machine (or in the optional compose service), with the models pulled:
  ```bash
  ollama pull gemma4:e2b
  ollama pull qwen3.5:9b
  ```
  Afterimage only talks to this local Ollama. It never uses a cloud AI service.
- Written permission from each business owner for every website page and every agent you add (`authorized: true` and `owner_contact` in the client file are required, and they mean it).

## Docker Compose
```bash
git clone https://github.com/arjunb21/afterimage && cd afterimage
cp .env.example .env          # then fill it in; never commit it
openssl rand -hex 32          # paste the result as AFTERIMAGE_DASHBOARD_TOKEN in .env
docker compose build
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD/clients:/config/clients" \
  -v "$PWD/docker/afterimage.yaml:/config/afterimage.yaml:ro" afterimage:local init my-client
```
`init` writes a commented `clients/my-client.yaml`; edit it (one file per client), then check every file and start:
```bash
docker compose run --rm afterimage validate
docker compose up -d
docker compose logs -f afterimage
```
The dashboard is published on the host's loopback only: open `http://127.0.0.1:4300/?token=<your token>` once; the token moves into a cookie. To reach it from elsewhere, put a reverse proxy with TLS and its own login in front, or use an SSH tunnel (`ssh -L 4300:127.0.0.1:4300 server`). Never publish port 4300 on a public interface.

What the compose file does for safety:
- both containers run as the unprivileged `node` user, with a read-only root filesystem, all Linux capabilities dropped and `no-new-privileges`;
- the database, snapshots and screenshots live in the `afterimage-data` volume; nothing else is writable;
- secrets reach the containers only as environment variables from `.env`, which git ignores; the dashboard container gets only its token.

Ollama on the host is reached through `host.docker.internal`. To run Ollama in Docker instead: `docker compose --profile ollama up -d`, set `AFTERIMAGE_OLLAMA_URL=http://ollama:11434` in `.env`, and pull the models with `docker compose exec ollama ollama pull gemma4:e2b` (and `qwen3.5:9b`).

## Plain Node (no Docker)
Node 24.2 or newer.
```bash
npm ci
npx playwright install --with-deps chromium
cat > afterimage.yaml <<'YAML'
data_dir: ./data
clients_dir: ./clients
ollama:
  base_url: http://127.0.0.1:11434
  models: { extraction: gemma4:e2b, questions: gemma4:e2b, judge: qwen3.5:9b }
dashboard: { host: 127.0.0.1, port: 4300 }   # loopback: no token needed
YAML
npx afterimage validate
npx afterimage run          # the scheduler; use systemd, launchd or pm2 to keep it running
npx afterimage dashboard    # in a second process
```
With systemd, run it as a dedicated user, put the secrets in an `EnvironmentFile=` readable only by that user, and add `Restart=on-failure`.

## Firewall the outgoing traffic (recommended)
Afterimage refuses private network addresses unless the authorized URL is itself local, but that check resolves DNS just before the request. A hostile DNS server could answer with a public address for the check and a private one a moment later (DNS rebinding). On a server, close that gap outside Afterimage too:
- let the Afterimage container reach only the internet, the Ollama port and your SMTP server, and block the rest of your private ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16` including cloud metadata at `169.254.169.254`, `fd00::/8`);
- with Docker, do this with an egress rule on the host (for example in the `DOCKER-USER` iptables chain) or by putting the container on a network whose only route is an egress proxy.

## Downtime and restarts
Everything Afterimage needs to resume is in the database: due website checks, queued questions, open stale episodes and alerts already sent. After a restart or downtime it catches up: overdue checks run first, queued questions are asked within the rate limits, a missed daily summary is sent once, and no alert is sent twice.

## Retention
Each client file sets how long snapshots, answers and screenshots are kept (defaults 30, 90 and 14 days). Cleanup runs daily; `afterimage cleanup` runs it now. Afterimage stores no customer data: only the business's public pages, its own test questions and the agents' answers.

## Backups
Back up the `afterimage-data` volume (or `data/`), for example with `sqlite3 /data/afterimage.db ".backup /backup/afterimage.db"` from a short-lived container. The client files are your own config: keep them in a private repository, without secrets.

## Updating
```bash
git pull && docker compose build && docker compose up -d
```
The database schema is upgraded in place at start-up.
