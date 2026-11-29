# Configuration Reference

JevGuard reads repository policy from `.jev/`:

```text
.jev/
├── rules.md       required to evaluate a turn
└── config.yaml    optional; absent means defaults
```

Both files are read once per attributed turn. A missing `.jev/rules.md` is not a
pass: the review becomes `UNAVAILABLE`.

Editing policy content needs no restart: the next attributed turn reads the current
files. Discovery of the plugin and its bundled `jevguard-rules` and `jev-init` skills,
by contrast, happens at OpenCode startup; restart OpenCode after installing or
updating the package. `jev-init` bootstraps both files only when neither exists;
afterward, `jevguard-rules` authors rules. Each skill's bundled validator reads only
the candidate policy files and reports safe counts, rule IDs, and parser error codes;
`jevguard-rules` never edits `.jev/config.yaml`, and `jev-init` writes it only as part
of a confirmed greenfield bootstrap.

## `rules.md`

Rules are Markdown so they can be authored, reviewed, and versioned alongside the
codebase. One document may declare any number of rules, and every rule block is
evaluated. The pack `jevguard init` writes, with a violating and a clean example per
rule, is documented in [rule packs](rule-packs.md).

```md
## ARCH-001

severity: error
scope: backend/**
scope: !backend/generated/**
evidence: code

### Rule

HTTP controllers must not contain business logic.

### Violation

A controller performs domain decisions, calculations, or state mutations directly.

### Allowed

Validation, HTTP mapping and delegation to services.

## TEST-001

severity: warning

### Rule

Behavior changes must arrive with tests.

### Violation

A behavior change has no corresponding test change.
```

### Document grammar

The parser is line-based and strict:

- The document is split into blocks at each `##` heading, in source order. A `##`
  heading is a rule heading only when followed by whitespace; `###` headings are
  sections. A block runs to the next `##` heading, and content before the first
  heading is ignored. A document with no `##` heading yields a single `MISSING_ID`
  failure.
- Each block is validated independently, so one invalid block does not suppress its
  valid siblings.
- The rule ID is the trimmed heading text and must match
  `[A-Za-z0-9][A-Za-z0-9._-]*`.
- IDs are compared across the whole document. When a valid ID appears more than
  once, every block with that ID is invalid (`DUPLICATE_ID`); blocks with other IDs
  are unaffected.
- Everything between a block's `##` heading and its first `###` heading is
  metadata. Blank lines are ignored. Any non-blank line must match `key: value`,
  and only `severity`, `scope`, and `evidence` are accepted. An unknown key, a
  duplicate of any key other than `scope`, or a line without `:` is invalid.
- `severity` is required and must be exactly `error` or `warning`.
- `scope` is optional and may repeat. Each `scope:` line adds one pattern: a
  leading `!` marks an exclusion, and every other pattern is an inclusion. A
  changed path is in scope when it matches at least one inclusion and no
  exclusion. A block that declares `scope` but has no inclusion — for example only
  `!`-exclusions — is invalid, and an empty `scope:` value is invalid. Each
  pattern is a glob where `*` matches within a path segment, `**` matches across
  segments, and `?` matches one non-separator character. Both `/` and `\`
  separators are normalized before matching. When `scope` is absent, every changed
  file in the turn is in scope. A single `scope: src/**` behaves exactly as before.
- `evidence` is optional and must be exactly `code`, `docs`, or `any`. It selects
  the extension class a rule's applicable files may draw from: `code` (the
  default) sends source, config, and data formats; `docs` sends prose
  documentation only (`.md`, `.mdx`, `.txt`); `any` sends both. Because the
  default is `code`, prose documentation no longer participates in a rule's
  evidence unless the rule opts in with `docs` or `any` — an intentional change so
  a code rule is not pulled into review by a documentation change alone. Config
  and data formats (for example `.json`, `.yaml`, `.yml`, `.toml`, `.xml`, `.csv`,
  `.tsv`) stay in the `code` class, so config rules keep their coverage.
- Section content is everything after a `###` heading until the next `###`
  heading, trimmed. Sections may appear in any order.

### Sections

| Section | Required | Requirement |
| --- | --- | --- |
| `### Rule` | Yes | Non-empty normative policy. |
| `### Violation` | Yes | Non-empty condition that breaches the policy. |
| `### Allowed` | No | Non-empty normative exception; must differ from `Violation`. |

Any other `###` heading is invalid. A repeated section is invalid. An empty
`Rule` or `Violation`, or an `Allowed` that is empty or identical to
`Violation`, is invalid.

A block is invalid when its rule ID is invalid or duplicated, its metadata is
malformed or duplicated, its `severity` is missing or invalid, its `scope` is
malformed (empty, or declared without an inclusion), its `evidence` is unknown, a
section is unknown or duplicated, or a required section is missing or empty. An
invalid block becomes a per-rule `UNAVAILABLE` result with reason `INVALID_RULE`;
Jev is never called for that block, and its valid siblings are still evaluated.

### Provenance preamble

A `.jev/rules.md` bootstrapped by `jev-init` begins with a fenced `yaml` manifest that
records where each rule came from. It sits before the first `##` rule heading, so the
parser ignores it, and it never carries policy:

```yaml
rules:
  ARCH-001:
    source: user
  LANG-002:
    source: inferred
    evidence:
      - AGENTS.md
      - package.json
```

Every valid rule has exactly one entry and every entry maps to a valid rule. `source`
is `user` or `inferred`; an `inferred` rule requires at least two safe
repository-relative POSIX evidence paths and `warning` severity. The bundled validator
enforces those two mechanical conditions and rejects `.git`, absolute, traversal, and
denied-secret evidence references; the skill's semantic bar — a normative document plus
independent agreeing evidence — is not machine-checkable. Provenance is authoring
metadata, not runtime policy: it does not change how any rule is evaluated. When
`jevguard-rules` later replaces the rules, it preserves this preamble and records the
rules the user requested as `source: user`.

### Scope behavior

Scope is evaluated per rule against the same attributed turn. A valid rule is
evaluated only when at least one changed file is both in scope and in the rule's
`evidence` class. A path is in scope when it matches at least one `scope:`
inclusion and no exclusion. When no attributed file qualifies, that rule is
`SKIPPED` with reason `NO_SCOPE_MATCH` and Jev is never called for it.

`Allowed` belongs to the same violation judgment. It is sent in the same Noul
criteria as `Rule` and `Violation`; it never creates a second model call or a
separate advisory exception.

## Built-in checks

Alongside the repository rules, JevGuard runs product-owned built-in checks with
their own fixed policy. They are not declared in `.jev/rules.md` and are not
configured by `.jev/config.yaml`.

`SCOPE-CREEP`, `COMPLEXITY`, and `TEST-ADEQUACY` are the implemented built-ins. Each
receives the turn's complete, safe attributed patch with no scope filtering.

`SCOPE-CREEP` asks whether the attributed change contains material functional,
behavioral, architectural, dependency, configuration, documentation, or refactoring
work the task did not request and that is not reasonably necessary to complete it. It
always uses fixed `error` thresholds — warn at `0.65`, fail at `0.90` — so
`.jev/config.yaml` cannot change its outcome.

`COMPLEXITY` asks whether the attributed change introduces material complexity that is
disproportionate to, or not reasonably necessary for, completing the task: unnecessary
abstractions, layers or indirections without proportional gain, new dependencies
without a clear need, excessive configuration, premature generalization, or structure
materially larger than the problem requires. It always uses a fixed advisory threshold
— warn at `0.50` — and can never fail, so `.jev/config.yaml` cannot change its outcome
or turn it into a failure.

`TEST-ADEQUACY` asks whether the attributed change adds or changes behavior that no
test it adds or updates exercises. Changes with no behavior — documentation, comments,
formatting, type-only edits, or a behavior-preserving refactor — and changes whose
behavior is already exercised by tests they do not need to touch are not violations.
It always uses a fixed advisory threshold — warn at `0.60` — and can never fail:
judging what is absent from a patch is the least reliable of the three, so
`.jev/config.yaml` cannot change its outcome or turn it into a failure.

The rule lane and the built-in batch run concurrently. The batch selects the turn's
complete, safe attributed patch once and sends `SCOPE-CREEP`, `COMPLEXITY`, and
`TEST-ADEQUACY` as three independent named answers in **one** Jev request. A single
shared FIFO concurrency limit caps in-flight Jev requests at two across the plugin
instance, counting the batch as one request, so completion timing never changes the
result order. Results are always the rules in source order, then `SCOPE-CREEP`,
`COMPLEXITY`, and `TEST-ADEQUACY`.

Each batch answer is validated on its own. A malformed, missing, or out-of-range
answer makes only that check `UNAVAILABLE`; the valid siblings still gate. A request
that fails at the envelope level makes every check `UNAVAILABLE` (`JEV_FAILURE`).

A built-in has no rule scope. No attributed patch makes all of them `SKIPPED`
(`NO_ATTRIBUTED_PATCH`), and blocked or oversized evidence makes all of them
`UNAVAILABLE` (`BLOCKED_EVIDENCE` or `OVERSIZED_DIFF`). A rule, policy-load, or config
failure never suppresses the batch: when `.jev/rules.md` is missing or
`.jev/config.yaml` is invalid, the rule lane degrades while the batch still runs. One
built-in's answer never suppresses another's. Built-ins are observe-only; their
verdicts affect the aggregate outcome but never block a turn.

## `config.yaml`

Configuration is optional. A missing file uses the defaults below. A present file
is parsed as strict YAML: multiple documents, duplicate keys, anchors, aliases,
and explicit tags are rejected.

```yaml
version: 1

thresholds:
  error:
    warn: 0.40
    fail: 0.70
  warning:
    warn: 0.60

remediation:
  auto_propose: true
  propose_on:
    - FAIL
  # model is optional; when absent the proposal uses the source session's model.
  # model: provider/model
```

Validation rules:

- `version` must be exactly `1`.
- `thresholds.error.warn`, `thresholds.error.fail`, and `thresholds.warning.warn`
  must be numbers in `[0, 1]`.
- `thresholds.error.warn` must be strictly less than `thresholds.error.fail`.
- `remediation` is optional. When absent, the defaults shown above apply.
- `remediation.auto_propose` must be a boolean.
- `remediation.propose_on` must be a non-empty list whose only accepted value is
  `FAIL`.
- `remediation.model` is optional. When absent, the OpenCode proposal uses the
  source session's model. When present it must be exactly one non-empty provider and one non-empty
  model separated by `/` (`provider/model`), with no whitespace and no additional
  `/`.
- Any other key inside `remediation` is invalid.

A present but invalid configuration — including an invalid `remediation` section — is
`INVALID_CONFIG` and makes the review `UNAVAILABLE`. JevGuard never guesses which
thresholds or remediation policy you intended.

### Thresholds

| Severity | PASS | WARN | FAIL |
| --- | ---: | ---: | ---: |
| `error` | below `warn` | `warn` through below `fail` | `fail` and above |
| `warning` | below `warn` | `warn` and above | never |

Defaults: `error` warns at `0.40` and fails at `0.70`; `warning` warns at `0.60`
and never fails.

These thresholds apply to repository rules only. The `SCOPE-CREEP` built-in always
uses its fixed `error` thresholds (`0.65`/`0.90`), and `COMPLEXITY` and
`TEST-ADEQUACY` always use their fixed `warning` thresholds (`0.50` and `0.60`) and
never fail, even when the configuration is absent or invalid.

## Evidence

The evidence policy is fixed in core, not read from `.jev/`. For each rule it
assembles a diff only from that rule's applicable files, caps every rendered slice at
`100000` characters, sends only common code and text extensions, and rejects sensitive
names, extensions, and directories. A scoped diff at or below the cap is one whole
slice; a larger diff is split, in attributed file order, into one slice per file, and
an individually oversized file is split into its ordered unified-diff hunks with the
file preamble repeated in every slice. A slice exactly at the cap is valid; nothing is
truncated, summarized, or dropped. A blocked applicable path still makes the whole rule
`UNAVAILABLE/BLOCKED_EVIDENCE` with no slice sent, and an unparseable oversized file or
an indivisible oversized hunk makes the whole rule `UNAVAILABLE/OVERSIZED_DIFF`. A
rule may produce at most 16 slices, and slicing may add at most 32 repository-rule Jev
calls per turn beyond one per applicable rule, reserved in policy source order; a rule
that does not fit is `UNAVAILABLE/SLICE_LIMIT_EXCEEDED` with no Jev call, and later
rules still use the remaining budget. Every problem is scoped to the affected matching
rule (never a partial judgment for that rule); rules whose applicable files are all
safe still run.

The extension allowlist is split into a code/data class and a prose-docs class, and
a rule's `evidence:` key selects which class it evaluates; the default `code`
excludes prose documentation. The built-ins use the full allowlist (both classes)
over every attributed file with a nonempty patch, with no scope filtering. An
oversized or blocked file makes a built-in `UNAVAILABLE`, never partially evaluated.
See the [security model](./security.md) for the defaults.

## Outcomes

Outcomes are per result: a repository rule or one of the built-ins.

| Outcome | Meaning |
| --- | --- |
| `PASS` | Applicable result evaluated and stayed below its warning threshold. |
| `WARN` | Applicable result evaluated and reached its warning threshold. |
| `FAIL` | An `error`-severity result evaluated at or above its failure threshold. `COMPLEXITY` and `TEST-ADEQUACY` are advisory and can never reach this outcome. |
| `SKIPPED` | No attributed patch (`NO_ATTRIBUTED_PATCH`), or no file matched the rule scope (`NO_SCOPE_MATCH`; rules only). |
| `UNAVAILABLE` | That result's evaluation could not safely or completely happen. |

`UNAVAILABLE` reasons: `INVALID_RULE`, `INVALID_CONFIG`, `MISSING_ATTRIBUTED_DIFF`,
`OVERSIZED_DIFF`, `BLOCKED_EVIDENCE`, `SLICE_LIMIT_EXCEEDED`, and `JEV_FAILURE`. A
built-in result can only carry `OVERSIZED_DIFF`, `BLOCKED_EVIDENCE`, or `JEV_FAILURE`.
`SKIPPED` and `UNAVAILABLE` are operational states, never semantic verdicts.

A repository rule evaluated from several slices aggregates deterministically: each
slice is gated on its own, the rule outcome is the highest slice outcome
(`FAIL > WARN > PASS`), and the rule's `violationProbability` is the maximum across its
slices. `PASS` requires every planned slice to pass and is never inferred from missing
work. Any failed, blocked, oversized, over-budget, or out-of-range slice makes the whole
rule `UNAVAILABLE`, and no successfully evaluated sibling probability is presented as a
partial verdict. The result records `evidenceMode` (`WHOLE`/`SLICED`), planned and
evaluated/failed/not-evaluated slice counts, ordered slice summaries, and per-slice
probabilities and gate outcomes for a complete result, without any diff content. The
built-ins never slice.

Not every `UNAVAILABLE` is a policy-rule result. A failure before any rule is
evaluated is reported by the rule lane as one synthetic aggregate entry with
`ruleId: null`, `severity: null`, and empty `scopedPaths`, rather than replicated
once per declared rule. When the attributed diff itself cannot be built
(`MISSING_ATTRIBUTED_DIFF`), that synthetic entry is the whole review. When the turn
is attributed but the policy files are unreadable or invalid
(`INVALID_RULE`/`INVALID_CONFIG`) or `.jev/rules.md` is missing (`INVALID_RULE`),
the synthetic entry covers the rule lane and every built-in still adds its own
result. The aggregate counts include every entry.

## Presentation

Each reviewed execution produces exactly one structured log entry for the whole
review, plus one transient toast on hosts that have a toast channel (the OpenCode
`2.2.x` server plugin has none, so there the log is the only channel). Review runs in
the background: the `session.execution.succeeded` handler returns as soon as the
serialized attribution step is scheduled, so policy reads, Jev requests, and
presentation are never on the agent's critical path. An `interrupted` or `failed`
execution is not reviewed; the plugin logs `JevGuard skipped · interrupted|failed`.
A unit the shutdown budget cuts before its review finishes is presented once as
`UNAVAILABLE/REVIEW_INTERRUPTED` (ADR 0021) and logs one `JevGuard review interrupted`
line per cut unit, at `warn`, with no field beyond the typed code.

- Toast: `JevGuard <OUTCOME>` where `<OUTCOME>` is the aggregate display outcome.
  The display precedence is `FAIL > UNAVAILABLE > WARN > PASS > SKIPPED`: any
  `FAIL` shows `FAIL`, otherwise any `UNAVAILABLE` shows `UNAVAILABLE`, and so on
  down to a review where every rule is `SKIPPED`. The message is a count summary
  such as `pass 1 · warn 1 · fail 1 · skipped 0 · unavailable 0`; when any rule was
  sliced it appends `· sliced <n> rules · slices <m>`. `PASS`/`WARN`/`FAIL` use
  `success`/`warning`/`error` variants; `SKIPPED` uses `info`; `UNAVAILABLE` uses
  `error`. Toasts last 5 seconds.
- Log: one entry with service `jevguard`. Its level follows the same aggregate
  display outcome: `info` for `PASS`/`SKIPPED`, `warn` for `WARN`, and `error` for
  `FAIL`/`UNAVAILABLE`. The entry carries the turn ID, the aggregate summary
  (highest verdict, whether any result was unavailable, and per-outcome counts), and
  the full result list. Each result carries its identity — `ruleId` for a rule or
  `checkId` for a built-in — its severity, and either the raw violation probability or
  the typed reason. The host log carries no file path and no slice metadata: scoped
  paths and per-slice detail (mode, counts, ordered slice summaries, per-slice
  probabilities and gate outcomes) exist only in the local review history described
  below. The log never carries diff content. Results have a fixed order: the rules in
  source order, then the
  `SCOPE-CREEP`, `COMPLEXITY`, and `TEST-ADEQUACY` built-ins. A review-level failure
  contributes its single synthetic entry (null rule ID and severity). All of them are
  included in the counts.

The toast is intentionally compact and never includes probabilities or paths. A
generic count summary does not mean every rule was evaluated: an `UNAVAILABLE`
result is a missing judgment, and it does not erase a known `FAIL` elsewhere in the
turn.

By default, OpenCode sees only these logs (and toasts, where available). The review itself
does not inject messages into the agent context, does not modify the source session,
and does not block a turn. A separate, configurable workflow can turn a review that
contains a `FAIL` into a proposal, as described below.

### Local review history

Every review is also appended to a bounded local history at
`~/.local/share/jevguard/reviews.jsonl`, or at
`<XDG_DATA_HOME>/jevguard/reviews.jsonl` when `XDG_DATA_HOME` is a non-empty absolute
path (a relative `XDG_DATA_HOME` is ignored). It stores only the review-log
projection allowlist plus a timestamp — the same entries as the host log, plus the
scoped paths and the slice metadata the host log leaves out — is local-only, rewrites
itself once it passes 5 MB keeping the newest records, and is safe to delete at any
time. `jevguard report` and
`jevguard report --json` aggregate it into outcome totals, reason breakdowns,
per-rule counts, slice coverage, and the per-rule feedback calibration (see
`jevguard feedback` below); a missing or empty file is a normal empty report.
See the [security model](./security.md) for exactly what it stores.

## CLI diagnostics and on-demand rule checks

These commands work from the terminal, outside any agent turn. They resolve the
project root as the first ancestor of the current directory that contains `.git` (a
file or a directory), or the current directory when none does.

### `jevguard init [--host <id>] [--global]`

The one-command onboarding. It detects the host (OpenCode by default, `--host
claude-code` for the other), registers the plugin in the project's host config
(`opencode.json`, or the Claude Code plugin at project scope), pinned to the version
the CLI was built with, and creates
`.jev/rules.md` with four commented example rules: `QUALITY-001` (tests),
`SECRETS-001`, `SCOPE-001` and `API-001`. `--global` registers the plugin at user
scope instead. It never asks and never replaces an existing file; a host that is
installed but outside the supported range is reported with the pin command and
nothing is written. Exit codes: `0` when it set something up or found it in place,
`2` when no supported host was found or the registration failed.

### `jevguard replay [--last <1-50>] [--rule <id>] [--json]`

Replays the repository rules over the newest commits, newest first (5 by default),
so a project sees what JevGuard would have said before it reviews a live turn. Each
commit's own patch is the unit and its subject is the task; merge commits and commits
without a patch are listed as skipped. It writes nothing: no review history, no file,
no repository change, and neither a diff nor a task reaches a log; the terminal shows
a short revision, the verdict and each rule's outcome. It costs one Jev call per rule
per reviewed commit, so `--last` is bounded to 50. Exit codes: `0` when it replayed,
`1` for invalid arguments, `2` when Git could not be read or the Jev port failed.

### `jevguard check --range <base>..<head> [--last <1-50>] [--rule <id>] [--strict] [--json | --annotations]`

The CI mode: it judges an existing commit range instead of a live turn. Each
non-merge commit's own patch is the unit and its subject is the task, exactly as
`jevguard replay` judges them (`check` and `replay` share the review path). Merge
commits are never units, so they neither count against the limit nor reach Jev.

- `--range <base>..<head>` takes exactly one `..` between two revisions. A revision
  starting with `-` or `^`, a triple dot (`base...head` would judge commits that are
  not in the head branch), whitespace and anything else outside branch names, tags,
  hexadecimal revisions and suffixes such as `HEAD~2` or `@{upstream}` is refused
  before Git runs. The work tree is the project root of the current directory.
- `--last <n>` reviews only the newest `n` commits, 1 to 50. Without it the whole
  range is used, up to 50 commits; a bigger range is refused with its count and exit
  `2` rather than silently truncated. Each rule over each reviewed commit is one Jev
  call.
- `--rule <id>` evaluates only that rule. A `--rule` that matches nothing is exit `2`.
- `--strict` makes a commit that could not be judged completely fail the check
  (exit `1`). Without it, `UNAVAILABLE`, an unparseable patch and a patch the reader
  cut at its 16 MiB bound (`DIFF_TOO_LARGE`) are reported as a warning and never fail.
- `--json` prints `{ "version": 1, "status": "CHECKED", "verdict", "summary", "commits" }`
  with the same allowlist projection as the structured log.
- `--annotations` prints GitHub Actions workflow commands (`::error` / `::warning`)
  next to the plain report. An annotation carries the severity, the rule ID, the
  commit revision and the probability.

Exit codes: `0` when no `error`-severity rule `FAIL`ed (warnings are fine, and so is a
`FAIL` of a `warning`-severity rule — the gate, not the check, decides thresholds);
`1` when an `error`-severity rule `FAIL`ed, or when a commit was not judged completely
with `--strict`; `2` when it could not run (invalid arguments, invalid or unknown
range, unknown rule, Git unavailable, or a range above the limit). Every mode
carries rule IDs, outcomes, commit revisions and the typed reason codes of commits
not judged completely; the text report gives each rule's ID and outcome only, the
JSON adds each rule's severity, probability and scoped paths plus the slice metadata
(slice index, path, kind and hunk ordinal) the review log projection allows, and an
annotation carries only the rule ID, the shortened commit revision, the probability
and the severity, plus the typed reason codes in the warning for commits not judged
completely. None of them ever carries the diff, the task (including the commit
subject) or a credential, and the command writes nothing: no review history, no
file, no repository change. `--staged` is recognized and refused: pre-commit is out
of v1 until the decision recorded in
[ADR 0023](./adr/0023-check-mode-in-ci.md). See [check mode](./check-mode.md) for
the GitHub Actions example and the `SCOPE-001` caveat.

### `jevguard setup [--host <id>] [--project] [--init] [--yes] [--agent-delivery]`

Sets everything up in one command, in this order: the Jev API key, the plugin on each
supported host, `delivery: agent`, and an optional starter policy. It prints the plan and
asks before each change. `--host opencode` or `--host claude-code` narrows the hosts and
`--project` installs at project scope. The OpenCode entry is written pinned to the
plugin version the CLI was built with (`@pablozrrrr/jevguard@<version>`); a registered
entry with another pin is re-pinned by the install step. The install step runs
`opencode --version` first: an OpenCode outside `>=2.2.2 <2.4` is refused with
`VERSION_UNSUPPORTED`, naming the range, the latest supported line and the pin command,
and no file is written; a version that cannot be read, or a binary that is not on
`PATH`, installs with a warning to run `jevguard doctor` after restarting OpenCode.

- API key: if none is found (OS credential store or the `TYPESAFE_API_KEY` override),
  setup runs the same hidden prompt as `jevguard login`. Without a terminal it cannot
  prompt: the other steps still run, setup exits 1 and tells you to run `jevguard login`
  in a terminal. The key is never printed.
- `delivery: agent`: asked per host ("Let Claude Code deliver JevGuard findings and the
  fix strategy to the agent automatically ..."), default No, written only to your
  user-level host file under `jevguard/` and never to the repository. `--agent-delivery`
  answers yes without asking.
- `.jev/rules.md`: a starter file is offered interactively and never overwrites an
  existing one. `--init` creates it without asking.
- `--yes` applies the plan without asking, but never turns on `delivery: agent` or
  creates `.jev/` unless `--agent-delivery` or `--init` is also given; a skipped step
  names the flag that would apply it. Without `--yes` and without a terminal, setup
  prints the plan, changes nothing and exits 1.

### `jevguard doctor [--json]`

A local diagnosis: no network, no Jev transport, no writes. Checks, in order:

| Check | Codes |
| --- | --- |
| `credential` | `CREDENTIAL_STORE`, `CREDENTIAL_ENVIRONMENT`, `MISSING_CREDENTIAL`, `STORE_READ_FAILURE` |
| `rules` | `RULES_VALID`, `RULES_INVALID`, `RULES_MISSING`, `RULES_READ_FAILURE`, `RULES_NOT_CHECKED` |
| `config` | `CONFIG_DEFAULTS`, `CONFIG_VALID`, `CONFIG_PARSE_INVALID`, `CONFIG_INVALID`, `REMEDIATION_INVALID`, `CONFIG_READ_FAILURE`, `CONFIG_NOT_CHECKED` |
| `opencode-plugin` | `REGISTERED`, `PIN_MISSING`, `PIN_MISMATCH`, `NOT_REGISTERED`, `INSPECTION_FAILED` |
| `opencode-plugin-runtime` | `RESOLVED`, `VERSION_MISMATCH`, `DIVERGENT_ENTRIES`, `NOT_CACHED`, `UNREADABLE`, `UNSUPPORTED`, `NOT_REGISTERED` |
| `opencode-version` | `VERSION_SUPPORTED`, `VERSION_UNSUPPORTED`, `VERSION_UNKNOWN` |
| `claude-plugin` | `INSTALLED`, `DISABLED`, `NOT_INSTALLED`, `INSPECTION_FAILED` |
| `claude-version` | `VERSION_SUPPORTED`, `VERSION_UNSUPPORTED`, `VERSION_UNKNOWN` |
| `claude-config` | `CONFIG_DIR_OVERRIDE`, `CONFIG_DIR_DEFAULT` |
| `claude-node` | `VERSION_SUPPORTED`, `VERSION_UNSUPPORTED`, `VERSION_UNKNOWN` |

A missing credential, missing or invalid rules, an invalid or unreadable config, and an
OpenCode version outside `>=2.2.2 <2.4` (pre-releases included) are `FAIL`. An
unregistered or uninspectable OpenCode plugin is `WARN`, and so is an OpenCode version
that `opencode --version` could not report, and a check skipped because the other
policy file could not be read. The overall status is the worst check. The OpenCode
check inspects the global `opencode.json` and the `opencode.json` in the current
directory. It is `OK` only when every registered entry (in `plugins` or the legacy
`plugin` list) pins the plugin version the CLI was built with; an entry without a
version (`PIN_MISSING`, so the host would resolve `@latest`) or pinning another one
(`PIN_MISMATCH`) is `WARN`, with the pin `jevguard install` writes. The version check
runs the `opencode` on `PATH` locally.

`opencode-plugin-runtime` proves the entry actually resolves, without starting OpenCode
and without calling a model: it reads the manifest the host's installer leaves in its
plugin cache (`~/.cache/opencode/npm/<spec>/<install>/node_modules/<package>/package.json`).
It is `OK` only when every registered entry resolves to the package, and to the pinned
version when the entry pins one (`RESOLVED`); a cache with another version is
`VERSION_MISMATCH`, entries of the package that resolve to different versions are
`DIVERGENT_ENTRIES`, an entry that is not in the cache yet is `NOT_CACHED`, and an install
that cannot be read is `UNREADABLE` — all `WARN`, each saying what to do. An entry that
is not a registry spec cannot be proven (`UNSUPPORTED`), and no entry is `NOT_REGISTERED`.
The report carries the package and the version, never a cache path, a diff, a task or a
credential.

The Claude Code checks run `claude plugin list --json`, `claude --version` and
`node --version`, which inherit the environment, so they see the plugins of the config
directory in use: `CLAUDE_CONFIG_DIR` when set and non-empty, otherwise `~/.claude`.
`claude-config` reports that path (`configDir` in `--json`) and nothing inside it, and
the plugin line names it too. `claude-plugin` is `OK` when JevGuard is installed and
enabled in the user or project scope, `WARN` when it is installed but disabled
(`claude plugin enable jevguard@jevguard`), not installed, or the list is unreadable.
`claude-node` needs Node `>=22.13.0` on `PATH` (the hook and the worker run with it):
an older Node is `FAIL`, a missing or unreadable one is `WARN`. `jevguard install` and
`setup` run the same `claude plugin` commands, so with `CLAUDE_CONFIG_DIR` set they
install into that directory and leave `~/.claude` alone; their prompt and result name
the directory.

Exit codes: `0` when no check is `FAIL` (warnings included), `1` when any check is
`FAIL`, and `1` with the usage text for invalid arguments.

`--json` prints `{ "version": 1, "projectRoot", "status", "checks": [...] }`. The
report carries statuses, codes, rule IDs and file paths only. It never carries the API
key or any part of it, rule text, or file contents.

### `jevguard rules check --diff <file|-> [--task <text>] [--rule <id>] [--json]`

Runs the repository rules over a unified diff:

- `--diff <file>` reads a diff file; `--diff -` reads standard input (a terminal is
  refused). Input is limited to 16 MiB and must be valid UTF-8. It must be `git diff`
  output (or a plain `---`/`+++` unified diff) with `a/` and `b/` path prefixes.
- `--task <text>` is the task Jev judges the change against. Without it, the fixed task
  "No task was provided. Judge the change against the rule on its own." is sent. The
  task appears in the process list, so it is not a place for secrets.
- `--rule <id>` evaluates only that rule. The filter applies before Jev and before the
  per-turn slice budget, so only the selected rule counts against the budget.
- `--json` prints `{ "version": 1, ...}` with the same allowlist projection as the
  structured log and the review history.

It uses the normal credential and, once the diff is accepted, applies the same scope
filtering, evidence policy (a denylisted or non-allowlisted scoped file makes the rule
`UNAVAILABLE` with `BLOCKED_EVIDENCE`), sliced evidence for large diffs and no partial
results as a review. A diff with no files, or no file in a rule's scope, is `SKIPPED` without
calling Jev. It runs no built-in checks, starts no remediation and records nothing in
the review history. The output lists each rule's outcome, probability, severity and
scoped paths or its typed reason, never the task or the diff.

The diff parser is strict. Anything it does not fully understand makes the command
refuse the whole diff (exit `2`, nothing sent to Jev) rather than evaluate part of it.
The refused cases, with their typed reason codes, are:

- `UNRECOGNIZED_DIFF`: text that is not git diff output, a preamble before the first
  `diff --git` line (`git log -p`, format-patch headers or a `-- ` signature), trailing
  content after a complete hunk, a malformed hunk header, or `---`/`+++` paths that
  disagree with the `diff --git` header.
- `COMBINED_DIFF`: `diff --cc` or `diff --combined` (merge diffs).
- `RENAMED_PATH`: a rename or copy that carries content changes. A pure rename or
  mode change without content is ignored.
- `UNSUPPORTED_PREFIX`: paths without `a/` and `b/` prefixes, such as `--no-prefix` or
  `diff.mnemonicPrefix` output. Run `git -c diff.mnemonicPrefix=false diff` instead.
- `TRUNCATED_HUNK`: a hunk that ends before its line counts, or a file header without
  hunks.
- `BINARY_PATCH`, `QUOTED_PATH` (git quotes unusual names) and `MISSING_PATH`.
- `DIFF_NOT_UTF8`: the input is not valid UTF-8.

Exit codes: `0` when it completed with no `FAIL` and no `UNAVAILABLE`; `1` when any
rule `FAIL`ed (even alongside `UNAVAILABLE`); `2` when it could not check completely —
invalid arguments, an unreadable or unsupported diff, a `--rule` that matches nothing,
or an `UNAVAILABLE` result with no `FAIL`. Errors are always plain text on standard
error, also with `--json`.

### `jevguard feedback [--json]` / `jevguard feedback <number> <right|wrong>`

Records whether a repository-rule `FAIL` was a real violation or a false alarm. It is
a local decision only: it never changes policy, thresholds, outcomes, or Jev calls.

- `jevguard feedback` lists the rule `FAIL`s you have not answered, newest first and
  numbered (at most 20; it prints `Showing k of n.` when more are pending). `--json`
  prints `{version: 1, listedAt, total, items: [{number, ruleId, turnId, timestamp,
  violationProbability}]}`.
- `jevguard feedback <number> right` marks a real violation and
  `jevguard feedback <number> wrong` marks a false alarm. The confirmation names the
  rule, its age, and its probability, as the listing showed them.
- Each listing pins its numbers: `<number>` always refers to the item shown by the
  last `jevguard feedback`, in any terminal, even if newer `FAIL`s arrive or other
  items are answered meanwhile. You can answer 1, 2, and 3 in sequence from one
  listing. If two listings run at once, the last one wins; the rule, age, and
  probability in the confirmation let you check.
- Only `FAIL`s of repository rules are covered; built-in checks are not.
- The last answer for a `FAIL` wins. Repeating the same answer writes nothing and
  prints `Already marked as ...`; a different answer prints `Changed to ... (was ...)`.
- An item that left the review history (rotation or a deleted history) is refused with
  exit 1 and nothing is written.
- Exit codes: `0` listed, recorded, or already recorded (an empty list is fine); `1`
  invalid input (usage, an answer other than `right`/`wrong`, a number not in the last
  list, no earlier listing, or an item no longer in the history); `2` the local files
  could not be read or written, including an unreadable review history, which never
  looks like an empty list.
- It needs no TTY, so it works from the `!` prefix in Claude Code and OpenCode.
- It covers reviews from both hosts, because both write the same local review history.
  The CLI reads the history under the `XDG_DATA_HOME` of the terminal it runs in; if the
  host runs with a different value, set it the same way for `jevguard report` and
  `jevguard feedback`.

`jevguard report` then shows, per rule, `feedback right R · wrong W · unanswered U ·
precision P`, where `precision` is `right / (right + wrong)`, or `n/a` until you
answer. Only feedback that matches a `FAIL` still in the history counts.

## Safe auto-propose remediation

This section describes the OpenCode behavior. Claude Code has its own opt-in; see
[Remediation proposals](#remediation-proposals) under Claude Code.

The review remains observe-only unless remediation is enabled, and the server plugin
delivers it inside the same plugin entrypoint. Remediation is controlled by
`remediation.auto_propose` (default `true`) and `remediation.propose_on` (default
`FAIL`). After presenting a review that contains any `FAIL`, the plugin sends one
aggregate proposal request to an isolated child session. It never edits code and
never applies a change.

The request aggregates every `FAIL` finding in the review — local `error`-severity
repository rules and the `SCOPE-CREEP` built-in — together with the turn's task and its
complete, safe, full attributed patch. `COMPLEXITY` and `TEST-ADEQUACY` are advisory
and never fail, and `warning` rules never fail, so none of them triggers a proposal. The patch is the same
complete attributed patch the review uses; there is no repository or global diff
fallback.

The full attributed patch must pass the safety policy. If any attributed file is
blocked or the patch is oversized, the plugin records no proposal at all — even when a
rule-scoped `FAIL` exists — because there is no complete safe evidence to send. The
task is capped at `16384` characters; a longer task records no proposal rather than
truncating evidence. With `delivery: agent` such a unit is still delivered, as findings
only (see below).

No agent is registered for the proposal. The plugin creates an isolated child
session parented to the source session with wildcard-deny permissions
(`{"*": "deny"}`), so it cannot call a tool, edit a file, or produce a patch, and
always passes an explicit model: `remediation.model` when present, otherwise the
source session's model. When neither is known, no proposal is created and one log
entry records `REMEDIATION_PROPOSAL_SKIPPED_NO_MODEL`. A proposal that does not finish
within 120 seconds is interrupted and logged as `REMEDIATION_PROPOSAL_TIMEOUT`. The
child session is excluded from review for the plugin lifetime, so a proposal can never
recurse or trigger a second one.

A contained proposal failure — an invalid model specifier, a child-session creation
failure, a prompt failure, or a timeout — writes one structured `error` log entry
whose `extra` carries only a typed reason code (`MODEL_SPECIFIER_INVALID`,
`CHILD_SESSION_FAILED`, `PROPOSAL_PROMPT_FAILED`, or `REMEDIATION_PROPOSAL_TIMEOUT`).
It never carries any task, diff, rule, finding, path, or credential.

At most one proposal is created per evaluated turn. There is no retry, loop, or
re-evaluation, and no automatic apply. The user reads the proposal, copies its manual
apply instruction into their normal coding agent, and applies it there. That apply is
an ordinary execution, so the server plugin reviews it normally when it succeeds,
exactly like any other turn.

### OpenCode `delivery: agent` (one delivery per unit)

By default OpenCode only observes: the proposal stays in its child session. You can opt
into one visible delivery to the agent in your own file, never in the repository:

```yaml
# <XDG_CONFIG_HOME | USERPROFILE | HOME/.config>/jevguard/opencode.yaml
remediation:
  enabled: true      # default false
  delivery: agent    # user | agent; default user
```

The file has no `model` key (the proposer uses `remediation.model` from `.jev/config.yaml`
or the session's model). It is located, refused inside the project or its Git working
tree, and validated exactly like Claude Code's `claude-code.yaml`; a refused file leaves
remediation off and logs one `warn` line, `JevGuard remediation is off · your
opencode.yaml is not valid (<reason>)`, with `USER_CONFIG_INVALID`,
`USER_CONFIG_IN_PROJECT` or `USER_CONFIG_UNREADABLE`. The repository's `.jev/config.yaml`
can only veto it with `remediation.auto_propose: false`. The legacy keys `mode` and
`max_attempts` are still accepted, change nothing and log one warning code each
(`REMEDIATION_LEGACY_MODE`, `REMEDIATION_LEGACY_MAX_ATTEMPTS`).

With `delivery: agent`, every reviewed execution with a `FAIL` of an `error` rule or a
built-in check gets one delivery. When the evidence is complete and safe, the proposer runs
in its deny-all child session in the background (it is not opened). The plugin then queues
at most one visible synthetic message into the originating session (description
`JevGuard remediation`). It carries the failing findings (id, description, severity,
probability, location with its hunk) and the strategy. Up to 32 findings are listed
(paths cut to 512 characters, texts to 1000) and the rest appear as
`+N more findings not listed`; the strategy is capped at 32768 characters and cut with a
`[truncated]` marker, and the whole message never exceeds 16384 characters. When the
proposer failed, or the diff is oversized or holds a blocked path so there is no proposer
request, the message carries the findings alone and says so. A location never names a
path the evidence policy blocks. It is sent only after the execution succeeded and only while
the session is idle, waiting up to 120 seconds for it; it never steers a running
execution and never hides the agent's reply. If the session stays busy or the host
refuses the message, nothing is sent and the proposal stays in the child session.

The execution the message causes is reviewed normally. If it fails, it gets its own
proposal in the child session but never another automatic delivery, so there is no loop.
At most 3 messages are sent per session for the plugin's lifetime, and a message that did
not reach the agent does not count.

### OpenCode 2.2.x and 2.3.x scope

- The plugin requires OpenCode `2.2.2` or later, within `2.2.x` or `2.3.x`
  (`>=2.2.2 <2.4`). The `2.3` plugin API only adds to the `2.2` one, and the host
  events the plugin reads keep their `data` shape.
- The unit of review is one execution (`session.execution.started` to
  `session.execution.succeeded`). Its patch is the host working-tree diff at the end
  minus the changes already present at the start.
- Files ignored by Git are explicitly out of scope: the working-tree diff does not
  show them. A write tool call on a path the diff cannot show makes the execution
  `UNAVAILABLE` (`INCOMPLETE_FILE_DIFF`) rather than reviewing a partial patch.
- Writes from an `interrupted` or `failed` execution stay on disk and become
  pre-existing changes of the next execution's snapshot; they are never attributed.
- Overlapping executions are not reviewed (`CONCURRENT_SESSIONS`, `BOUNDARY_RACE`); a
  missing start yields `MISSING_TURN_START`. Nested child sessions count as part of
  their parent execution.
- The one-shot `opencode run` child loads the project plugin like the TUI does: on
  `2.3.0` the child started the same server and loaded the project entry on Linux and
  Windows. On Windows the host does not print the `loading plugin` server line even
  with `--print-logs`, so loading there was observed through a canary module's own side
  effects. A review finished before the exit was observed on Linux only. What it cannot
  guarantee on any OS is time — the process can exit before the background review
  finishes. Use the TUI, or `opencode serve` with `opencode run --server`.
  No secret is carried, and no payload, task, diff, or secret is logged.

## Claude Code

JevGuard also reviews work done in Claude Code through a separate plugin. It is
background and observe-only like the OpenCode plugin: it never changes what Claude
sees, never prompts, blocks, or edits, unless you opt in to `delivery: agent` under
[Remediation proposals](#remediation-proposals). Each reviewed unit is recorded in the
[local review history](#local-review-history), which `jevguard report` reads and `jevguard feedback` answers against, and its
result is also shown to you only, inside the session (see
[In-session results](#in-session-results)). Remediation proposals are off by default and
strategy-only; see [Remediation proposals](#remediation-proposals).

### Install

The plugin is distributed through a Claude Code marketplace served from this
repository. Inside Claude Code:

```text
/plugin marketplace add pablozr/JevGuard
/plugin install jevguard@jevguard
```

or from a terminal:

```sh
claude plugin marketplace add pablozr/JevGuard
claude plugin install jevguard@jevguard
```

Claude Code downloads the published package `@pablozrrrr/jevguard-claude-code` at the
exact version pinned in the catalog and, because the package ships an
`npm-shrinkwrap.json`, installs the one native dependency, `@napi-rs/keyring`, for your
platform with `--ignore-scripts`. There is no `--plugin-dir` flag and no manual
`npm ci`.

To update, run `/plugin marketplace update jevguard` (or enable the marketplace
auto-update) and then update the plugin.

The credential comes from `jevguard login` and lives in the operating system credential
store, so the OpenCode plugin and the Claude Code plugin share it. Run `jevguard login`
once; nothing is stored in the plugin, the catalog, or the repository.

### Local development

To test a build from this repository instead of the published package:

```sh
bun packages/claude-code-plugin/scripts/build-artifact.ts
cd packages/claude-code-plugin/dist
npm ci --omit=dev
claude --plugin-dir <absolute path to that dist directory>
```

`npm ci --omit=dev` installs the native `@napi-rs/keyring` that reads the credential.
Claude Code does not install dependencies for a directory loaded with `--plugin-dir`.

Requirements:

- `npm` and `git` on `PATH`: Claude Code uses `npm` to install the keyring and `git`
  to read the marketplace catalog.
- `node` on `PATH`, version 22.13 or newer. The hook and the review worker run with
  `node`. Claude Code's native installer does not necessarily provide Node. Without
  Node the hook cannot run, so nothing is reviewed and the Claude Code session is
  unaffected.
- A credential from `jevguard login` (stored in the OS credential store). In CI, set
  `TYPESAFE_API_KEY` in the process environment. Without a credential, or without the
  keyring binary, a review is recorded as `UNAVAILABLE` (`JEV_FAILURE`); the hook is
  never affected, and `TYPESAFE_API_KEY` still works without the keyring.
- Rules in `.jev/rules.md` and optional `.jev/config.yaml`, exactly as for OpenCode.

### What is reviewed

Claude Code does not expose a complete, attributed historical diff, so the plugin
reviews a smaller set of work that it can prove:

- **Unit of work.** A unit opens at the first user prompt after the previous unit
  closed and closes at the first main `Stop` with no active background tasks. It may
  contain several prompts, and all of them are the task. Delegated subagents and
  background subagents count as part of the unit. Work interrupted without a closing
  `Stop` is not reviewed.
- **Where the unit is judged.** The unit's repository is the Git work tree of its first
  write-capable evidence — the file an edit names, or the folder a shell or MCP call is
  run from when that folder is inside a work tree
  ([ADR 0018](./adr/0018-project-root-from-the-edited-repository.md)). It is fixed once
  per unit: a later edit or call in **another** work tree makes the unit `UNAVAILABLE`
  (`MULTIPLE_REPOSITORIES`), and a shell or MCP call run from outside every work tree
  before the unit's repository is known leaves no proof
  (`PROJECT_ROOT_UNRESOLVED`). A call made from a folder that is not a work tree, after
  the repository is known, is fenced at the unit's repository like any other. A session
  that runs outside the repository it edits — an agent in its own folder changing a
  repository by absolute path — is reviewed when its first write-capable evidence is in
  the repository, and `.jev/rules.md` is read from that repository. A project that is not a Git work tree is still reviewed
  from the files its edits name, and its shell calls have no Git proof, as before.
- **Evidence.** Only files named by `Write`, `Edit`, `MultiEdit`, and `NotebookEdit`
  calls (including those of subagents), plus files a shell command changed. The patch
  is each file's net change from its state before the unit to its final state. No
  repository-wide diff is ever used.
- **Shell and MCP.** Each foreground shell call (Bash or PowerShell) and each MCP
  tool call (`mcp__*`, [ADR 0017](./adr/0017-mcp-calls-fenced-by-git-snapshot.md)) is
  bracketed by a
  read-only Git picture of the working tree. Before the call the hook records the HEAD
  commit and keeps the content of every file that is already modified; the call's
  change is the difference in file content between before and after. A file
  unmodified before the call is compared with its version in the HEAD recorded before
  the call, so a `commit`, `push` or `git add` that changes no file adds nothing, while
  `git switch`, `checkout`, `reset --hard`, `merge`, `pull` or `stash` add the content
  they change, as the agent's change. A file already modified before the unit that a
  shell command then changes (a formatter, `git checkout --`) is reviewed against its
  content right before that command. A Git-ignored file written by a shell command is
  outside the evidence, by design, and so is a file an MCP server writes there. An MCP
  call that changes no file adds nothing. MCP calls that overlap in time (a turn that
  starts several `mcp__*` calls together) are fenced as one batch: the picture is taken
  before the first and after the last of them, and their combined change is the unit's.
  Their window cannot be shared with a shell call or an edit, and a call that starts
  before the first picture is on disk comes before the fence; either way the unit is
  `UNAVAILABLE`. The host's resource tools (`ListMcpResourcesTool`, `ReadMcpResourceTool`,
  `ReadMcpResourceDirTool`) run code on an MCP server and are fenced like an `mcp__*`
  call, whatever the tool is meant to read. Set `JEVGUARD_CLAUDE_SHELL_GIT_DIFF=0` to turn
  this capture off; shell and MCP calls then make the unit `UNAVAILABLE`.
  The diff has fixed limits per hook call: 2000 dirty entries (and 2000 paths changed
  between the two HEADs), 16 MiB of read content, 40 Git object reads (two per file
  unmodified before the call that the call changes), 16 MiB of Git output, 2 s per Git
  call and 3 s in total. These values are not configurable. When any limit is exceeded
  the unit is `UNAVAILABLE` (`SHELL_DIFF_LIMIT_EXCEEDED`) and is never reviewed with
  partial evidence, so a very large or heavily dirty repository, or a switch between
  distant branches, can make units with shell calls unreviewable.
- **Refused evidence.** A blocked path (see the [security model](./security.md)), a
  link, a file that is not UTF-8 text without NUL, or a file over 1 MiB makes the unit
  `UNAVAILABLE`, and its content is never read or stored.
- **Not provable.** A shell call in the background, a shell or MCP call without its Pre/Post pair,
  an MCP call whose Git snapshot fails or exceeds a limit, a batch of MCP calls whose window
  a shell call or an edit shares or that a member joins before its first picture is taken,
  a unit that spans two repositories, a shell or MCP call run from outside every work tree
  before the unit's repository is known, a shell or MCP call inside the unit's repository
  whose `cwd` cannot report a work tree, an unknown tool that may
  write, a prompt
  that is not text, or a write by a process that is not attributed to the unit all make
  the unit `UNAVAILABLE`. A unit with no changed file and no write-capable tool is
  `SKIPPED` without calling Jev.

### In-session results

A small user-interface module bundled with the plugin (`hooks/jevguard-ui.js`) shows
the result of each reviewed unit in the Claude Code session. It is presentation only:
it reads a small local feed, never calls Jev, never reads a credential, and adds
nothing to the conversation the model sees. There is no slash command, because a
command result is also read by the model.

- While a unit is reviewed the status line shows `JevGuard reviewing unit N...`.
- A faint transcript line (not sent to the model) shows the outcome, the rules that
  failed or warned with the violation probability, typed reasons, and acquisition
  causes. `SKIPPED` units only update the status line.
- A `FAIL` also raises a toast naming the failing rule or check ids.
- The status line keeps the latest result.

Examples:

```text
JevGuard PASS · unit 2 · pass 3 · skipped 1
JevGuard WARN · unit 3 · warn: TEST-001 47% · pass 3
JevGuard FAIL · unit 4 · fail: ARCH-001 91% · warn: SCOPE-CREEP 52% · pass 2
JevGuard UNAVAILABLE · unit 5 · unavailable: review MISSING_ATTRIBUTED_DIFF (SHELL_BACKGROUND)
JevGuard UNAVAILABLE · unit 6 · unavailable: ARCH-001 JEV_FAILURE, COMPLEXITY JEV_FAILURE
```

The text is English only and carries ids, percentages, counts and closed codes, never
file paths, rule text or findings. Jev returns a probability, not prose, so there is
no explanation beyond the typed reason. At most five ids are listed per group, then
`+N more`.

After each main-loop turn the module polls the feed every 2 seconds for 45 seconds,
extended while a review is pending (up to 150 seconds per review, at most 15 minutes
in total). A review that finishes after that, or one that started more than 150
seconds before the session was reloaded, is not shown; it is still in
`jevguard report`, which remains the complete record. The
terminal and desktop surfaces draw these lines; `claude -p` ends before a review
finishes.

### Remediation proposals

Remediation is off. You turn it on in your own file, never in the repository:

```yaml
# <XDG_CONFIG_HOME | USERPROFILE | HOME/.config>/jevguard/claude-code.yaml
remediation:
  enabled: true      # default false
  delivery: user     # user | agent
  model: sonnet      # optional; Claude alias or id; default: the session's model
```

The same file may carry an `enforce` section. It is off by default, and only this file
can turn it on. When it is on, the `Stop` hook acts on the review the worker records for
the closing unit: a turn whose allowlisted `error` rule reaches `FAIL` is held and the
agent continues with a reason that names the failing rule IDs and nothing else
([ADR 0022](./adr/0022-enforce-fail-via-stop-hook.md)). Every other turn ends exactly as
before.

```yaml
enforce:
  enabled: true               # default false; only this user file can enable it
  rules: [SECRETS-001, DESTRUCTIVE-001]   # allowlist; required when enabled
  budget_ms: 8000             # 2000..15000; default 8000
```

A rule ID is one token (letters, digits, `.`, `_`, `-`; at most 64 characters), so the
block reason can never carry prose. Two entries are dropped from the effective
allowlist with a warning each: a repeated rule (`DUPLICATE_RULE`) and a built-in check
ID such as `SCOPE-CREEP`, `COMPLEXITY` or `TEST-ADEQUACY` (`BUILT_IN_CANNOT_BLOCK`) —
a built-in never blocks. Enforce can only block on a local rule with severity `error`,
and a `warning` rule cannot reach `FAIL`, so listing one never blocks. An allowlist left
empty by those drops blocks nothing and the hook does not wait for the review at all.
An absent section
or `enabled: false` is off; an unknown section key, an unknown top-level key, a wrong
type, an out-of-range budget or `enabled: true` without an allowlist makes the file
invalid. A section that is off is still validated, so a typo never hides until it is
turned on. The file is refused when it lives in the project or its Git tree, so a
repository can never switch enforce on for its users.

The gate decides in a fixed order, and every guard fails open. A section that is off or
absent is silent. An invalid file is logged as one closed code and blocks nothing. The
session must be positively interactive. An active or unreadable background task, a
`Stop` that is already continuing a turn (`stop_hook_active`), a unit it blocked before
and a unit the user acknowledged all end the turn with no decision. Only then does the
hook wait for the review,
at most `budget_ms` and never past its own allowance. A review that does not settle in
time, a worker that never writes one, and a handoff that could not be written are all a
no decision: the turn ends and the review still lands in history. `UNAVAILABLE` and
`SKIPPED` never block. When it does block, the unit is remembered in the session's state
without content, so the same unit is blocked once (ADR 0022, decisions 4, 5, 7 and 8).
The hook log keeps closed codes only.

Enforce and remediation coexist and are configured independently, `delivery: agent`
included (ADR 0022, decision 9). For a unit that fails, the block reason goes to the
agent in the continued turn, and the remediation proposal — when it is enabled and
settles in its own budget — is delivered as it is today. Neither suppresses the other,
and each keeps its own closed codes in its own log. A remediation proposal never lifts
a block, and a block never changes a proposal.

The session check reads two markers the host puts in the environment of every process it
starts, hooks included: `CLAUDE_CODE_SESSION_ATTENDED` is `"1"` when a person is
attending the session and `"0"` when not, and `CLAUDE_CODE_ENTRYPOINT` names the surface
that started it (`cli`, `sdk-cli`, `sdk-ts`, `sdk-py`). Only `"1"` from a non-headless
entrypoint counts as interactive; an absent, empty or unexpected value, or `"1"` next to
an SDK entrypoint, is unknown and treated as non-interactive. `claude -p`, the SDK and CI
therefore never block.

A hook is silent in every case except that one: the JSON
`{"decision":"block","reason":"…"}` is the only thing a hook ever writes to stdout, and
it is written once, synchronously, before the process exits.

Only the user can accept a `FAIL` for one unit. `jevguard ack` lists the units a block
could affect (newest first and numbered from the local review history) and
`jevguard ack <number>` records the chosen one after an explicit confirmation. The
acknowledgement ledger is
`<XDG_DATA_HOME or ~/.local/share>/jevguard/enforce-acks.jsonl`: it keeps the unit code,
the blocking rule IDs and the timestamp, nothing else, and it is bounded (it rewrites
itself once it passes 256 KB, keeping the newest 1000 records, and at most 32 rule IDs
per line). Before waiting for a review, the gate reads the ledger for the closing unit:
an acknowledged unit is not blocked again, the hook records `ENFORCE_ACKED` and it does
not wait at all, since nothing the review says could change the outcome. A ledger that
cannot be read is a closed code (`ENFORCE_ACK_UNREADABLE`) and counts as no
acknowledgement, so a broken file never turns enforce off on its own. Only
`jevguard ack <number>` requires an interactive terminal: it has no non-interactive
form and no flag skips the confirmation, so an agent shell cannot acknowledge a unit on
your behalf (listing runs anywhere, including a non-interactive shell). An
acknowledgement changes nothing in the review, the rule or the finding — it only
silences the gate for that unit.

The file is read by the worker and, for enforce, by the `Stop` hook itself.
`XDG_CONFIG_HOME` is used only when it is an absolute
path; otherwise `USERPROFILE` and then `HOME` plus `.config`. It is refused when its
real path is inside the project root or inside the Git working tree that contains it
(letter case never matters). It is validated strictly: an unknown key, a wrong
type, a `delivery` other than `user` or `agent`, or a `model` that is not a Claude alias
or id (a `provider/model` specifier is invalid) makes the whole file invalid, and nothing
is proposed. The worker log then holds one closed code:
`REMEDIATION_USER_CONFIG_INVALID`, `REMEDIATION_USER_CONFIG_IN_PROJECT` or
`REMEDIATION_USER_CONFIG_UNREADABLE`.

When a review of a unit has a `FAIL` with complete safe evidence, the worker builds the
same aggregate request as the OpenCode proposer (every `FAIL` finding, the task, the
complete attributed patch; same limits) and the in-session module drafts a strategy with
one call to the model, using the session's model unless you set `model`. It never edits
code and never applies anything; there is no retry. The result is shown as follows.

- **`delivery: user` (default).** A panel titled `JevGuard proposal` shows the strategy
  and a button that copies the manual apply instruction; a toast announces it. The panel
  and its text are not sent to the model. Where the terminal is narrower than 144 columns
  the panel cannot be placed without your action, so the proposal is also written to the
  transcript as faint lines of at most 1900 characters.
- **`delivery: agent` (explicit opt-in).** The module also submits one visible message
  from the plugin to the agent (never as if you typed it), which starts a turn once the
  session is idle. The message lists every failing finding (id, description, severity,
  probability, location with its hunk) and the strategy, followed by a constraint not to
  touch tests, configuration, dependencies or `.jev/`. If the model call fails, the
  findings are delivered alone and a failure line says why; a unit with no proposer
  request (oversized diff or a blocked path) skips the model call and is delivered the
  same way, with no failure line. Up to 32 findings are listed (paths cut to 512
  characters, texts to 1000) and the rest appear as `+N more findings not listed`; the
  message never exceeds 16384 characters, so the strategy is cut with a `[truncated]`
  marker first. At most one such message
  follows a unit you started, at most 3 are sent per session (the count survives a reload
  and a `/resume`, and only a message the host accepted counts), and the turn they cause
  is reviewed normally but never triggers another. The fourth delivery in a session is
  shown in the panel instead, with a line saying the limit was reached. If the host
  refuses the message, the panel shows the proposal and a `DELIVERY_FAILED` line. The
  proposal text is shown without control characters and capped at 32768 characters. A
  request for another session than the one running is never submitted; the module says
  `remediation not sent · other session`.

The legacy keys `mode` and `max_attempts` are still accepted, change nothing and make
the worker log `REMEDIATION_LEGACY_MODE` or `REMEDIATION_LEGACY_MAX_ATTEMPTS`; the repository's
`.jev/config.yaml` can only veto remediation with `remediation.auto_propose: false` and
cannot set `delivery`.



A failure shows a generic toast and one transcript line with a closed code
(`REQUEST_UNREADABLE`, `REQUEST_INVALID`, `MODEL_REFUSED`, `MODEL_API_ERROR`,
`MODEL_EMPTY_REPLY`, `MODEL_ABORTED` or `DELIVERY_FAILED`), never the task, patch or
findings. In `.jev/config.yaml`, `remediation.auto_propose: false` still disables
proposals for the project, but a `remediation.model` there is ignored on Claude Code
(logged as `REMEDIATION_PROJECT_MODEL_IGNORED`). `delivery` is not accepted in
`.jev/config.yaml`. There is no slash command to reopen the panel, because a command
result is also read by the model.

### Headless sessions (`claude -p` and the Agent SDK)

Headless runs (`CLAUDE_CODE_ENTRYPOINT=sdk-cli`, `CLAUDE_CODE_SESSION_ATTENDED=0`) review
work the same way as the terminal; only the presentation differs.

- Hooks run as usual (every event in `hooks.json`: `SessionStart`, `UserPromptSubmit`,
  `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `SubagentStart`, `SubagentStop`,
  `Stop`, `StopFailure`, `SessionEnd`) with `CLAUDE_PLUGIN_DATA` and `CLAUDE_PROJECT_DIR`
  set. A unit closes at a main-agent `Stop` with no active background task, or at a
  `StopFailure` (recorded as `TURN_FAILED`), and the worker starts.
- The worker is detached: it outlives the session process and records the review in the
  feed and the local history about a second after the unit closes. It stops after at
  most 15 minutes. On POSIX it runs in its own process group, so killing the session's
  process tree does not stop it. On Windows this is not confirmed: `taskkill /T` may stop
  it together with the session.
- The UI module loads. `$.ui.log` and `$.ui.status` reach the SDK host as `system`
  messages with subtype `ui_log` / `ui_status` and `plugin: "jevguard"`; the model never
  sees them. Showing them is up to the host.
- A one-shot run ends right after `Stop`, before the review finishes, so its result is
  never emitted. Resuming the session later does not show it either: on resume the
  module marks every recorded review as already seen, so a proposal recorded for that
  unit is not run either. Remediation proposals and `delivery: agent` need the module
  alive after the review, so they do not run in one-shot sessions.
- Only `ui_log` and `ui_status` were measured. Long-lived SDK sessions, where the module
  stays alive, and how a host handles `ui.toast` or `ui.open` (which falls back to
  `ui.log` when the panel cannot open) were not.
- `jevguard report` and the session's feed file remain the complete record.

### Local state

The hook keeps bounded state under `${CLAUDE_PLUGIN_DATA}/claude-code/`, with
directories at mode `0700` and files at `0600` on POSIX (the user-profile ACL applies
on Windows). When a unit closes it leaves one handoff in `handoff/`; a detached worker
reviews it, appends the result to `reviews.jsonl`, and deletes it. State and handoffs
unconsumed for 24 hours are removed, and ending a session deletes its open state.
Around each shell call the hook also keeps, until the call ends, the content of the
allowed files that were already modified (at most 16 MiB). The
hook and worker write only closed codes to `hook-log.jsonl` and `worker-log.jsonl`
(each bounded to 256 KiB), never a task, patch, path, finding, or credential. The one
exception is the name of a tool the plugin's closed list does not know
(`UNKNOWN_TOOL:<name>`, a bounded identifier and never the tool's input): it is there so
a tool that should be on the list can be found in the log.

`reviews.jsonl` is the local history. For the in-session display the worker also
appends to a small per-session feed at
`<XDG_DATA_HOME or ~/.local/share>/jevguard/claude-code/feed/<sessionId>.jsonl`
(`USERPROFILE` is used before `HOME` when both are set). It holds only ids, outcomes,
probabilities, typed reasons, counts and slice counts, is bounded to 256 KiB, uses
modes `0600`/`0700` on POSIX, and a file untouched for 24 hours is deleted. It can
be deleted at any time; only the in-session display is lost.

When remediation is on, the worker also writes one private request per proposal to
`<XDG_DATA_HOME or ~/.local/share>/jevguard/claude-code/proposals/<sessionId>/`. It holds
the task and the attributed patch, uses modes `0600`/`0700` on POSIX, is blanked by the
module as soon as it reads it and removed by the worker when blank or older than 24
hours (at the worker's next run).
