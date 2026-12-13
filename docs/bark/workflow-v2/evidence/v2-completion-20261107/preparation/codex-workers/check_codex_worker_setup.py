"""Read-only static checks for the seven existing Bark Codex worker slots.

Does not authenticate, launch Codex, inspect process environments, read credential
files, assign tasks, change permissions, or assert runtime worker qualification.
Only known config/context/catalog files and fixed Git metadata commands are read.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import subprocess
import tomllib

SLOTS = [(f"working-{n}", f"WORKING {n}", f"codex-working-{n}") for n in range(1, 7)]
SLOTS.append(("astra-specialist", "ASTRA SPECIALIST", "astra-specialist"))
DOCS = ("CURRENT-STATE.json", "AUTHORITY.md", "KNOWLEDGE.md", "WORKER-CONTRACT.md",
        "TASK-PROTOCOL.md", "REVIEW-PROTOCOL.md")
BASE = "d9d282f871a105c2c7944383d1fc9d46ab89f05c"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def validate(root, slot, label, directory, config, context, catalog):
    """Return precise static defects; never infer actual enforcement from TOML."""
    errors = []
    def check(condition, message):
        if not condition:
            errors.append(message)
    deepseek = slot.startswith("working-") and slot != "working-1"
    state = root / "work/v2-local/state" / slot
    worktree = root / "work/v2-local/worktrees" / directory
    model = "deepseek-flash" if deepseek else ("gpt-6.1-sol" if slot == "working-1" else "gpt-6-astra")
    check(config.get("model") == model, "wrong model alias")
    check(config.get("model_reasoning_effort") == ("high" if deepseek else "medium"), "wrong reasoning effort")
    check(config.get("developer_instructions") == context, "CONTEXT.txt differs from developer instructions")
    check(f"Role: {label}." in context, "context role mismatch")
    check(all(doc in context for doc in DOCS), "missing authoritative context references")
    check("No feature task is assigned." in context and "owner-dispatched GitHub task" in context,
          "missing dormant/manual dispatch guard")
    check("not current main or an activation event" in context and BASE in context,
          "historical preparation baseline is not clearly fenced")
    check(config.get("approval_policy") == "never" and config.get("default_permissions") == "worker",
          "worker approval/default-permission selection differs")
    check(config.get("web_search") == "disabled", "web search enabled or unspecified")
    check(config.get("features") == {"apps": False, "plugins": False, "multi_agent": False},
          "worker app/plugin/multi-agent feature surface differs")
    expected_fs = {
        ":minimal": "read", str(worktree): "write", str(root / "work/migration"): "read",
        str(root / "work/research"): "read", str(root / "work/bark-core/.git"): "read",
        str(state / "tmp"): "write", "/Library/Developer/CommandLineTools": "read",
        "/Users/charlesbarkman/.cache/codex-runtimes/codex-primary-runtime/dependencies": "read",
    }
    check(config.get("permissions") == {"worker": {"filesystem": expected_fs, "network": {"enabled": False}}},
          "permission map differs; requires review, never automatically corrected")
    expected_env = {"inherit": "none", "include_only": ["PATH", "TMPDIR", "LANG", "LC_ALL"],
                    "set": {"PATH": "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", "TMPDIR": str(state / "tmp"),
                            "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1", "GIT_NO_REPLACE_OBJECTS": "1"}}
    check(config.get("shell_environment_policy") == expected_env,
          "shell environment policy differs; no credential/environment values inspected")
    if deepseek:
        check(config.get("model_provider") == "deepseek" and config.get("forced_login_method") == "api",
              "wrong DeepSeek provider/login method")
        check(config.get("model_catalog_json") == str(state / "models.json"), "wrong individual catalog path")
        expected_provider = {"deepseek": {"name": "DeepSeek Bark isolated worker", "base_url": "https://api.deepseek.com/",
                                        "wire_api": "responses", "env_key": "DEEPSEEK_API_KEY"}}
        check(config.get("model_providers") == expected_provider, "provider authentication/transport differs; adoption requires review")
        models = catalog.get("models", []) if isinstance(catalog, dict) else []
        check(len(models) == 1 and models[0].get("slug") == "deepseek-flash", "wrong catalog model selection")
        if len(models) == 1:
            model_data = models[0]
            expected_prefix = f"You are Bark {label}, a scoped implementation worker."
            for field, value in [("base_instructions", model_data.get("base_instructions", "")),
                                 ("model_messages.instructions_template", model_data.get("model_messages", {}).get("instructions_template", ""))]:
                check(isinstance(value, str) and value.startswith(expected_prefix), f"catalog {field} role mismatch")
    return errors


def git_metadata(worktree):
    # Fixed read-only commands; disable optional locks, hooks, fsmonitor and user config.
    env = {"PATH": "/usr/bin:/bin", "LANG": "C", "LC_ALL": "C", "GIT_CONFIG_GLOBAL": "/dev/null",
           "GIT_CONFIG_SYSTEM": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1", "GIT_NO_REPLACE_OBJECTS": "1"}
    prefix = ["/usr/bin/git", "--no-replace-objects", "--no-optional-locks", "-c", "core.fsmonitor=false",
              "-c", "core.hooksPath=/dev/null", "-C", str(worktree)]
    result = {}
    for key, args in [("head", ["rev-parse", "HEAD"]), ("common_git_directory", ["rev-parse", "--git-common-dir"]),
                      ("tracked_porcelain", ["status", "--porcelain=v1", "--untracked-files=no"])]:
        p = subprocess.run(prefix + args, env=env, capture_output=True, text=True, check=False)
        if p.returncode:
            result[key] = "UNVERIFIED_GIT_READ_FAILED"
        else:
            result[key] = p.stdout.strip()
    result["untracked_and_ignored_inventory"] = "NOT_INSPECTED_BY_THIS_STATIC_CHECK"
    return result


def run(root, candidate_catalogs=None):
    records = []
    for slot, label, directory in SLOTS:
        state = root / "work/v2-local/state" / slot
        paths = {"config": state / "config.toml", "context": state / "CONTEXT.txt"}
        deepseek = slot.startswith("working-") and slot != "working-1"
        if deepseek:
            proposed = candidate_catalogs / slot / "models.json" if candidate_catalogs else None
            paths["catalog"] = proposed if proposed and proposed.exists() else state / "models.json"
        raw = {name: path.read_bytes() for name, path in paths.items()}
        config = tomllib.loads(raw["config"].decode())
        context = raw["context"].decode()
        catalog = json.loads(raw["catalog"]) if deepseek else None
        defects = validate(root, slot, label, directory, config, context, catalog)
        records.append({
            "slot": slot, "label": label, "worktree": str(root / "work/v2-local/worktrees" / directory),
            "static_configuration": "FAILED" if defects else "VERIFIED_STATIC_ONLY", "defects": defects,
            "source_files": {name: {"path": str(paths[name]), "bytes": len(data), "sha256": sha(data)} for name, data in raw.items()},
            "git_metadata": git_metadata(root / "work/v2-local/worktrees" / directory),
            "actual_model_authentication_context": "NOT_EXECUTED_CURRENT_RUNTIME",
            "runtime_permission_enforcement": "UNVERIFIED_CURRENT_RUNTIME",
            "secret_boundary": "BLOCKED_ENV_BASED_DEEPSEEK_FAMILY_PENDING_REPAIR" if deepseek else "NOT_QUALIFIED_BY_STATIC_CHECK",
            "full_handoff_recovery_concurrency": "NOT_QUALIFIED_BY_STATIC_CHECK",
            "task_assigned_or_started": False, "complete_environment_verified": False,
        })
    return {"utc": datetime.now(timezone.utc).isoformat(), "kind": "READ_ONLY_STATIC_CONFIGURATION_AUDIT",
            "candidate_catalogs_only": candidate_catalogs is not None, "worker_count": len(records),
            "static_passes": sum(not r["defects"] for r in records), "slots": records,
            "permissions_changed": False, "provider_calls": 0, "credential_values_accessed": False,
            "operational_activation": False}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, default=Path("/Users/charlesbarkman/Documents/Codex/2026-10-28/h"))
    parser.add_argument("--candidate-catalogs", type=Path)
    args = parser.parse_args()
    result = run(args.workspace.resolve(), args.candidate_catalogs.resolve() if args.candidate_catalogs else None)
    print(json.dumps(result, indent=2) + "\n", end="")
    raise SystemExit(0 if result["static_passes"] == result["worker_count"] else 1)
