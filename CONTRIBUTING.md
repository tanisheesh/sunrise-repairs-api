# Contributing to Sunrise Repairs API

Thanks for helping improve **Sunrise Repairs API**! Bug reports, focused fixes, tests, and documentation updates are always welcome.

> [!IMPORTANT]
> Before writing code, read [`AGENTS.md`](AGENTS.md) for this repo's exact code style, API, security, and testing rules, and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) to see where modules live.
> For security issues, **do not** open a public issue — report privately via [`SECURITY.md`](SECURITY.md).

---

## Before You Start

- **Found a bug?** Search existing issues first, then open a [bug report](../../issues/new?template=bug_report.yml).
- **Proposing a feature or refactor?** Open a [feature request](../../issues/new?template=feature_request.yml) first so we align on scope and architecture before you invest time.
- **Small fixes** (typos, docs, broken links, isolated bugs with a regression test) can go straight to a pull request.
- Participation is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).

---

## Local Development

Full environment setup, env vars, and troubleshooting live in [`docs/SETUP.md`](docs/SETUP.md). Quick summary (needs Node 22.13 or newer; there is nothing to install):

```bash
git clone https://github.com/<your-github-username>/sunrise-repairs-api   # your fork
cd sunrise-repairs-api
npm test      # 42 tests, about 1.5 seconds
npm start     # http://127.0.0.1:3000, creates ./data/sunrise.db
```

The project has zero npm dependencies, so there is no install step. `npm test` is also the only local check: there are no lint, format, typecheck, or build scripts by design (plain JavaScript on Node's built-in test runner).

---

## Development Workflow

1. **Create a focused branch** from `main` (one logical change per PR):

   | Branch prefix | Use for |
   |---|---|
   | `feat/` | New feature (e.g. `feat/booking-lookup`) |
   | `fix/` | Bug fix (e.g. `fix/phone-normalisation`) |
   | `docs/` | Documentation updates |
   | `refactor/` | Internal cleanup without behavior change |
   | `test/` | Test coverage additions |
   | `chore/` | Tooling, CI, config, dependencies |

2. **Follow repo conventions** in [`AGENTS.md`](AGENTS.md) — keep files under 300 lines, validate inputs at the HTTP boundary, never replace the database-enforced uniqueness with a check-then-insert, and include tests covering happy paths + edge cases.
3. **Run all local checks** before pushing:

   ```bash
   npm test
   ```

4. **Open a pull request** targeting `main`:
   - Use the commit format for the PR title too, because the squash merge turns it into the commit on `main` (e.g. `✨ bookings: add lookup by phone`).
   - Fill out the PR template explaining **what** changed, **why**, and **how** it was verified.
   - Update docs, `src/openapi.js` (the live OpenAPI spec), or `CHANGELOG.md` in the **same PR** when behavior changes.

---

## Automated PR Gates

Every pull request runs automated checks before it can be squash-merged into `main`:

| Check | What it enforces |
|---|---|
| **CI** | `npm test` on Node 22 — API flows, bad-input matrix, 20-request race, index-mutation proof, idempotency, and two-process concurrency tests |
| **CodeQL** | Static security analysis across application code |
| **Secret Scan** | Gitleaks check blocking committed tokens or credentials |
| **Dependency Review** | Blocks new high/critical CVEs and incompatible licenses (mostly a guard: the project has zero runtime dependencies) |
| **AI Review** | [`AGENTS.md`](AGENTS.md) and `.coderabbit.yaml` configure CodeRabbit when the CodeRabbit app is installed on the repository |

> [!TIP]
> Never bypass failing checks by deleting tests, skipping suites, or weakening the mutation check. If an unrelated test fails, call it out explicitly in the PR description.

---

## AI-Assisted Contributions

Using AI coding assistants is fine, provided the contributor takes full ownership of the submission:

- You must understand every line in the diff and run the full local verification suite yourself.
- Submissions must follow [`AGENTS.md`](AGENTS.md) — no drive-by AI-generated bloat, hallucinated APIs, fake metrics, or unverified refactors.
- Disclose significant AI assistance in the PR description if applicable.

---

## Commit Messages

Commits follow an emoji-prefixed format:

```text
<emoji> [#issue] [scope:] <message in present tense, lowercase>
```

| Emoji | Type | Example |
|---|---|---|
| ✨ | New feature | `✨ #12 bookings: add lookup by phone` |
| 🐛 | Bug fix | `🐛 auth: fix redirect loop on logout` |
| 🎊 | Improvement | `🎊 slots: return remaining count with each day` |
| ♻️ | Refactor | `♻️ extract request hashing into its own module` |
| 📚 | Docs | `📚 add deploy guide` |
| 🧪 | Tests | `🧪 cover empty-slot-day response` |
| 🔨 | Chore / config | `🔨 update ci workflow config` |
| 👆 | Dependency update | `👆 upgrade node engine floor` |
| 🔒 | Security | `🔒 reject oversized request bodies early` |
| 💀 | Code deletion | `💀 remove unused legacy route` |
| 📁 | Database change | `📁 add index on bookings status` |

Breaking changes add `🚨 BREAKING CHANGE: <what breaks>` in the commit body.

---

## Pull Request Checklist

- [ ] Branch is up to date with `main`
- [ ] `npm test` passes locally (42 tests)
- [ ] New logic/bugfixes include corresponding unit, integration, or regression tests
- [ ] Changes follow [`AGENTS.md`](AGENTS.md) (file structure, validation, concurrency, and security rules)
- [ ] Docs, `src/openapi.js`, `.env.example`, and `CHANGELOG.md` updated where relevant
- [ ] PR title follows the commit format and the description explains **what** and **why**

PRs are reviewed promptly. Feedback is always about the code, never the person.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
