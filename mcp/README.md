# Mentazia MCP Server

[Mentazia](https://www.mentazia.com), published by Optimium Nexus, LLC, measures and improves how AI
answer engines — ChatGPT, Gemini, Google AI Overviews, and others — mention, cite, and describe your
brand. Its MCP server lets an AI client read that data and manage the prompts Mentazia tracks, so you
can ask how a brand is doing and why without copying numbers between windows.

- Endpoint: `https://app.mentazia.com/api/mcp` (Streamable HTTP)
- Auth: sign in from the client with OAuth — no app to register — or send an API key as a bearer token
- Setup per client: **Settings → MCP** in your workspace

## Connect

Most clients only need the URL, then ask you to sign in the first time they use it.

```bash
# Every client installed on this machine
npx add-mcp https://app.mentazia.com/api/mcp --name mentazia

# Claude Code (then run /mcp and choose Authenticate)
claude mcp add --transport http mentazia https://app.mentazia.com/api/mcp

# Codex
codex mcp add mentazia --url https://app.mentazia.com/api/mcp && codex mcp login mentazia

# VS Code
code --add-mcp '{"name":"mentazia","type":"http","url":"https://app.mentazia.com/api/mcp"}'
```

In Claude.ai, ChatGPT, Cursor, and other clients, add a remote MCP server with the same
URL. **Settings → MCP** in your workspace has step-by-step setup for each one.

For a client that can't open a browser, issue an API key under **Settings → API Keys** and send it
as `Authorization: Bearer elmo_...`. A key can be read-only and narrowed to selected brands.

## Tools

| Tool | What It Does |
| --- | --- |
| `whoami` | What this connection is and what it can access |
| `list_models` | The AI models this instance knows about and which it tracks |
| `list_brands`, `get_brand` | Brands you track and their domains, aliases, models, cadence, and the country and language AI answers are read from |
| `list_competitors` | Competitors tracked for a brand |
| `list_prompts`, `list_prompt_tags` | Tracked prompts and their tags |
| `get_analytics` | Visibility, share of voice, sentiment, and position over a time window |
| `get_prompt_performance` | The same metrics broken down by prompt |
| `get_citations` | The pages and domains AI answers cite |
| `get_query_fanout` | The web searches models ran before answering |
| `get_opportunities` | The latest opportunities report: what to write, what to fix, and the risks found |
| `list_runs`, `get_run` | Recorded answers for a prompt, and one answer's full text and citations |
| `get_billing` | Plan and usage |
| `create_prompts`, `update_prompt` | Add and edit tracked prompts (needs write access) |

A connection only sees the tools it's allowed to call.

## Try

> What is the visibility and share of voice for each tagged prompt in Mentazia for Acme?

> What are some AEO opportunities for Acme?

## Self-Hosting

Mentazia is MIT-licensed. A self-hosted instance serves the same endpoint at `<APP_URL>/api/mcp`.
