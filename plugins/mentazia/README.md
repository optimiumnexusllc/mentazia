# Mentazia for Cursor

Connects Cursor to the MCP server of [Mentazia](https://www.mentazia.com) (`https://app.mentazia.com/api/mcp`), so the agent can read how AI answer engines describe and cite your brand and manage the prompts Mentazia tracks.

Cursor asks you to sign in to Mentazia the first time the server is used. Every workspace also documents its connection under **Settings → MCP**.

A self-hosted instance serves the same endpoint on its own address; point `~/.cursor/mcp.json` at `<your APP_URL>/api/mcp` instead of installing this plugin.
