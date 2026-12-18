# Tools, skills and MCP audit

Snapshot of what is available to agents on the owner's machine, checked **2026-12-18**. Re-run the audit when tools change (`workflows.md` §6). Status: ✅ in use / works, ⚠️ needs action, ➖ available but not relevant to Rebloom.

## Recommended per task

| Task | Use |
|---|---|
| Spec → plan → build → PR | `/spartan:spec`, `/spartan:plan`, `/spartan:build`, `/spartan:pr-ready` |
| Bug | `superpowers:systematic-debugging` or `/spartan:debug` |
| Test-first | `superpowers:test-driven-development`, `mattpocock-skills:tdd` |
| Review | `qa-engineer` agent, `/code-review`, `/spartan:gate-review` |
| Keep diffs small | `ponytail` (always on), `/simplify` |
| Terse output, fewer tokens | `caveman` (always on), `tokeneconomizer`; `rtk` once installed |
| Expo motion / native feel | `animate-expo`, `mobile-native`, `ios-hig-design` (project skill) |
| UI design | `product-designer` agent, `/spartan:ux`, `design-workflow`, `frontend-design` |
| Copy | `no-ai-slop` (project skill) |
| Growth | `improve-retention`, `monetizing-innovation` (project skills) |
| Security | `security-checklist`, `js-security-audit`, `/security-review` |
| Expo / library docs | Context7 MCP, `docs.expo.dev/llms.txt` |

## Plugins (user level)

| Plugin | Version | Status |
|---|---|---|
| ponytail | 4.10.0 | ✅ active every session (laziest working solution) |
| caveman | 4.0.1 | ✅ active every session (terse output) |
| superpowers | 6.3.0 | ✅ TDD, debugging, plans, verification |
| mattpocock-skills | 1.3.1 | ✅ tdd, diagnosing-bugs, code-review, pr |
| tokeneconomizer | 0.1.0 | ✅ token use status |
| code-simplifier | 1.0.0 | ✅ |
| frontend-design | 1.1.1 | ✅ (landing) |
| awwwards, jury | ea8f145 | ➖ landing polish only |
| watch | 0.3.2 | ⚠️ its SessionStart hook says setup needs attention; run `/watch` once |

## Skills

- **Project** (`.claude/skills/`, from `wondelai/skills` @ 436074a): `improve-retention`, `ios-hig-design`, `monetizing-innovation`, `no-ai-slop`. ⚠️ `no-ai-slop` is not in `skills-lock.json`, and the folder plus lockfile are untracked: commit them so every clone gets the same skills.
- **User** (`~/.claude/skills/`, 173): relevant groups are spartan (`~/.claude/commands/spartan/`), superpowers, `testing-strategies`, `security-checklist`, `js-security-audit`, `animate-expo`, `mobile-native`, `apple-design`, `design-workflow`, `design-intelligence`, `deep-research`, `remotion-*` (brand motion). ➖ Not relevant here: `planetscale-*`, `terraform-*`, `kotlin-best-practices`, `ops-*`, `higgsfield-*` (needs credits), `investor-*`.
- **GSD** (`gsd-*`, ~70): a parallel planning system. Rebloom uses spartan + `.planning/`; don't mix the two in one feature.

## Agents

- **Project** (`.claude/agents/`): `product-designer`, `mobile-engineer`, `backend-engineer`, `qa-engineer`, `release-engineer` (`AGENTS.md` §7).
- **User** (`~/.claude/agents/`): `design-critic`, `ai-designer`, `phase-reviewer`, `solution-architect-cto`, `idea-killer`, `research-planner`, `gsd-*`. ➖ `micronaut-backend-expert`, `infrastructure-expert`, `sre-architect` (other stacks).

## MCP servers

| Server | Scope | Status | Action |
|---|---|---|---|
| supabase | project `.mcp.json` | ✅ docs, database, functions, branching | Read-only use on production (`CLAUDE.md`: changes only via `db push`) |
| Context7 | connector | ✅ | Library docs before writing code |
| Notion | connector | ✅ | Product docs, roadmap |
| GitHub (`gh` CLI) | CLI | ✅ logged in | PRs, CI |
| Vercel, Cloudflare (bindings), Resend, Gmail, Google Drive | connectors | ➖ | Cloudflare bindings server is deprecated by Cloudflare; landing deploys through CI anyway |
| Higgsfield | connector | ⚠️ needs credits | Use only with the user's yes (it spends money) |
| visvarupa | local (this project) | ⚠️ fails: HTTP 402 payment required | Remove from the project's local MCP config, or pay; user decides |
| openmotion | user | ⚠️ fails: endpoint not found | Fix the URL or remove; user decides |
| gemini-notebook-mcp | user | ➖ | Research notebooks |

## CLIs

| CLI | Status |
|---|---|
| node, npx, bun, gh, docker | ✅ installed |
| Supabase CLI | ✅ via `npx -y supabase@3` (no global install needed) |
| EAS CLI | ✅ via `npx eas-cli@latest` (no `eas.json` yet) |
| rtk | ⚠️ not installed. Token-saving proxy for shell output (github.com/rtk-ai/rtk). Install needs the user's OK |
| gitleaks | ➖ not installed; GitHub secret scanning preferred (`decisions.md` D-11) |

## Repo security settings (GitHub)

Public repo. Secret scanning, push protection and Dependabot security updates are **off**. Turning them on is a settings change: the user decides (`decisions.md` D-11).
