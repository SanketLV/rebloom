# References

Docs that Rebloom work relies on. Every external link was checked on **2026-12-18** (HTTP 200, and the page title matched where noted). Re-check a link before quoting it; add new ones with the date you checked them. Use the versioned Expo docs for SDK 58, never memory.

Copies of third-party docs are not stored here (copyright and staleness): link to the source, and write only our own notes.

## Rebloom stack

| Topic | Link | Use it for |
|---|---|---|
| Expo SDK 58 API reference | https://docs.expo.dev/versions/v58.0.0/ | Every Expo module API |
| Expo docs index for LLMs | https://docs.expo.dev/llms.txt | Finding the right Expo page; corrects common LLM mistakes |
| Expo Router | https://docs.expo.dev/router/introduction/ | Routes, layouts, `Link`, `router` |
| Expo unit testing (jest-expo) | https://docs.expo.dev/develop/unit-testing/ | Jest setup |
| Expo ESLint | https://docs.expo.dev/guides/using-eslint/ | `expo lint` config |
| EAS overview | https://docs.expo.dev/eas/ | Cloud build, submit, update |
| EAS Build | https://docs.expo.dev/build/introduction/ | `eas.json` profiles |
| EAS Submit | https://docs.expo.dev/submit/introduction/ | Store upload |
| EAS Update | https://docs.expo.dev/eas-update/introduction/ | OTA fixes and rollback |
| React Native accessibility | https://reactnative.dev/docs/accessibility | Roles, labels, live regions, announcements |
| React Native Testing Library | https://callstack.github.io/react-native-testing-library/ | Component and flow tests |
| Jest | https://jestjs.io/docs/getting-started | Test runner |
| fast-check | https://fast-check.dev/docs/introduction/ | Property tests for high-risk logic |
| Supabase CLI (local dev) | https://supabase.com/docs/guides/local-development/cli/getting-started | Local stack, migrations |
| Supabase Row Level Security | https://supabase.com/docs/guides/database/postgres/row-level-security | Owner-only policies |
| Supabase testing (pgTAP) | https://supabase.com/docs/guides/local-development/testing/overview | `supabase test db` |
| Supabase Edge Functions | https://supabase.com/docs/guides/functions | `diagnose`, `delete-account` |
| Supabase anonymous sign-in | https://supabase.com/docs/guides/auth/auth-anonymous | Scan accounts |
| supabase-js reference | https://supabase.com/docs/reference/javascript/introduction | Client calls (pinned version!) |
| plant.id API v3 (Kindwise) | https://documenter.getpostman.com/view/24599534/2s93z5A4v2 | Diagnosis request/response (title verified) |
| Kindwise plant.id product page | https://www.kindwise.com/plant-id | Plans, terms entry point |
| Vite | https://vite.dev/guide/ | Landing build |
| Vitest | https://vitest.dev/guide/ | Landing tests |
| Cloudflare Workers | https://developers.cloudflare.com/workers/ | Landing hosting |

## Standards

| Topic | Link | Use it for |
|---|---|---|
| WCAG 2.2 | https://www.w3.org/TR/WCAG22/ | Accessibility AA criteria (`AGENTS.md` §5) |
| Apple HIG: Accessibility | https://developer.apple.com/design/human-interface-guidelines/accessibility | iOS targets, VoiceOver, Dynamic Type |
| Android accessibility | https://developer.android.com/guide/topics/ui/accessibility | TalkBack, 48 dp targets |
| OWASP MASVS | https://mas.owasp.org/MASVS/ | Mobile security requirements |
| OWASP Mobile Top 10 | https://owasp.org/www-project-mobile-top-10/ | Threat checklist for reviews |
| GitHub Actions hardening | https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions | SHA pinning, least-privilege tokens |
| npm audit | https://docs.npmjs.com/cli/v11/commands/npm-audit | Dependency advisories |
| gitleaks | https://github.com/gitleaks/gitleaks | Local secret scan, if ever needed |
| App Store Review Guidelines | https://developer.apple.com/app-store/review/guidelines/ | Store release |
| Google Play Data safety | https://support.google.com/googleplay/android-developer/answer/10787469 | Play data-safety form |
| Conventional Commits | https://www.conventionalcommits.org/en/v1.0.0/ | Commit messages (`fix(scan): …`) |

## Agent tooling

| Topic | Link | Use it for |
|---|---|---|
| Claude Code subagents | https://code.claude.com/docs/en/sub-agents | `.claude/agents/` format |
| Claude Code memory (CLAUDE.md, imports) | https://code.claude.com/docs/en/memory | How `@AGENTS.md` is loaded |
| AGENTS.md convention | https://agents.md/ | Root `AGENTS.md` read by other agents |
| rtk (token-saving CLI proxy) | https://github.com/rtk-ai/rtk | Not installed; see `tooling-audit.md` |

## In this repo

| What | Where |
|---|---|
| Rules, roles, standards | `AGENTS.md`, `app/AGENTS.md`, `review.md` |
| Backend rules and commands | `supabase/README.md` |
| App structure, fakes, backend use | `app/README.md` |
| Specs and plans | `.planning/specs/`, `.planning/plans/` |
| Screen designs | `.planning/design/screens/` |
| Brand kit | `brand/kit/` (brand book: `brand/kit/brand-book.html`) |
| Tools, skills and MCP audit | `references/tooling-audit.md` |

## Outside the repo (need the user's login)

- Notion "AI Plant Doctor App": product docs, roadmap database.
- Design canvases on claude.ai: "Rebloom App Screens", "Plant Doctor Color Palettes".
