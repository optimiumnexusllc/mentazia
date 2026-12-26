# Mentazia CLI (development)

This CLI is inherited from [Elmo](https://github.com/elmohq/elmo), the MIT-licensed project Mentazia is built from. Its binary (`elmo`), its config folder (`~/.elmo`) and its package name (`@elmohq/cli`) are kept as they were, so existing checkouts, the e2e suite and local stacks keep working. It is not published by Mentazia.

**To install Mentazia on a server, use [`deploy/get.sh`](../../deploy/get.sh)**, described in the [main README](../../README.md). The CLI is for development: it runs a local stack built from this checkout.

## Use it from a checkout

Requires Node.js 24, pnpm and Docker with Docker Compose.

```bash
pnpm install
pnpm cli:link        # builds the CLI and links the `elmo` binary

elmo init --dev      # interactive setup, builds the images from this checkout
elmo compose up -d   # then open http://localhost:1515
```

`elmo init` writes `elmo.yaml` and `.env` to `~/.elmo` (or `--dir <path>`). Without `--dev`, it pulls the upstream Elmo images (`elmohq/elmo-*`), not Mentazia.

## Commands

| Command                    | Description                                                                                          |
| -------------------------- | ---------------------------------------------------------------------------------------------------- |
| `elmo init`                | Interactive wizard to set up a local instance                                                        |
| `elmo compose <args...>`   | Run any `docker compose` command against the local stack (`up -d`, `down`, `logs -f`, `build`, `ps`) |
| `elmo edit <env\|compose>` | Change API keys, scrape targets, or the Docker Compose YAML                                          |
| `elmo upgrade`             | Move the stack to this CLI's version: runs migrations, re-pins image tags, and restarts it           |
| `elmo audit <url>`         | Check how well AI agents can reach and read a site (sent as `MentaziaBot/1.0`)                       |

Run `elmo --help` or `elmo <command> --help` for every flag.

## Telemetry

The CLI and the worker send usage events only to the PostHog project set in the stack's own `.env` (`VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST`), the same one the web app uses. `elmo init` sets none, so nothing is sent by default. `DISABLE_TELEMETRY=1` turns it off even when a key is set.

## Contact

Questions: [contact@mentazia.com](mailto:contact@mentazia.com). Contributions: see [CONTRIBUTING.md](../../CONTRIBUTING.md).
