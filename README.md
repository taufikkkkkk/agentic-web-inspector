# Agentic Web Inspector & JSON Generator

A static-first, browser-based developer tool for auditing, visually authoring, diffing, and executing **Open Agentic Web (MVP Profile 0.3)** multi-agent websites — directly in the client tab with zero backend proxy required.

## Core Features

1. **Live Conformance Inspector & CORS Probe**
   - Inspect any remote Agentic Web URL or edit `agent-manifest.json`, `.network.json`, and `links.json` live.
   - Validates `spec_version`, `front_man` reachability, `peer_policy` / `allowed_peers` consistency, `actions.agentTools`, circular delegation detection, leaked API key scanning, and live CORS headers.
2. **Interactive Visual Graph & Diff-Before-Deploy Generator**
   - Drag-and-drop multi-agent graph distinguishing internal delegations, Website Actions, Cross-Site Peer links, and circular loops.
   - Visual node editor synchronized two-way with JSON, one-click **Auto-Fix**, line-by-line **Diff Viewer**, and client-side `.zip` deploy bundle export (including `_headers` for CORS).
3. **Browser Runtime Sandbox + BYOK + Peer Consent Modal**
   - Run multi-agent networks directly in the browser using **Bring Your Own Key (BYOK)** for Gemini, OpenAI, or OpenRouter (plus an Offline Simulator mode for instant zero-key testing).
   - Real-time **Transparency Trace Log** showing active agents, tool calls, origins contacted, HTTP statuses, and latency.
   - Enforces `peer_policy` and prompts an explicit **Cross-Site Peer Consent Modal** before contacting external peer origins.
4. **Self-Hosted Built-in Peer Agent (`inspector_suite`)**
   - Publishes its own `/agent-manifest.json`, `/inspector_suite.network.json`, and `/links.json` with CORS headers enabled so visitors and external peer sites can invoke `inspector_concierge` (`manifest_auditor` & `config_fixer`).

## Community Helper CLI

Other Open Agentic Web participants can validate their local `public/` directory or deployed HTTPS origin using our zero-dependency Node.js CLI:

~~~bash
# Check local files before deploy
node community-helper/check-agent-web.mjs ./public

# Check a live deployed site + CORS headers
node community-helper/check-agent-web.mjs [https://your-agent-site.pages.dev](https://your-agent-site.pages.dev)
~~~

## Local Development & Static Build

~~~bash
npm install
npm run dev      # http://localhost:5173
npm run build    # outputs static bundle to dist/
~~~

Deploy the `dist/` folder directly to **Cloudflare Pages**, **Netlify**, or **GitHub Pages**. The included `public/_headers` file automatically configures `Access-Control-Allow-Origin: *` on Cloudflare Pages and Netlify.