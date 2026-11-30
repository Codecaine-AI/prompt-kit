# Prompt Kit untangle guards

Run these commands at the repository root with the workspace dependencies linked.

```sh
bun scripts/untangle/preflight.ts scan
bun scripts/untangle/preflight.ts run -- bun --version
bun scripts/untangle/capture.ts --out first.json
bun scripts/untangle/capture.ts --out second.json
bun scripts/untangle/capture-diff.ts first.json second.json
bunx --bun tsc -p scripts/untangle/tsconfig.json --noEmit
bun test ./scripts/untangle
```

## Isolation preflight

The scan reads tracked TypeScript files in packages and scripts. It prints each environment name, its class and its first source location. It includes literal helper arguments and known dependency reads. Stage new files before scanning them.

The runner builds a child environment in a fresh temp directory. It copies PATH, creates an empty configuration file, and disables Bun dotenv loading. It checks path confinement, reserved ports, secrets and loopback URLs before starting the command. A URL must refuse a TCP connection. The child keeps the command's working directory and exit status.

## Read capture

Capture copies this checkout's manifest and catalogs into a fresh workspace. It reads tools, guidance, prompts, checks and requests through the in-process interaction service. It records annotation responses, rendered text and canonical hashes. The capture includes every capabilities page and every guidance part for each profile.

The three write tools are prompts_apply_ops, prompts_request_reply and prompts_undo. The output lists these tools and the skipped event stream. The prompts_begin call creates an in-memory task for read coverage.

Two raw captures differed in the temp path, project ID suffix, discovery configuration fingerprint and task IDs. The first two depend on the workspace location. The fingerprint includes the project root. Capture replaces these values throughout each result, including arrays and text replies. It preserves snapshot IDs, timestamps, prompt hashes and declaration fingerprints.

Run a capture in each checkout under comparison. The diff command prints each changed JSON path and exits with status 1. Equal files produce no output and exit with status 0.

## Current fixture limits

- The promptEditorPrompt fixture has a resolved request. It has no open request to list.
- The corpus contains an agent prompt. It lacks generic and single-output prompts.
- The corpus uses an agent declaration. It lacks standalone and undeclared prompts.
- A read-only task has no changed revision to report.
- GET /api/events is a continuous stream and is skipped.
