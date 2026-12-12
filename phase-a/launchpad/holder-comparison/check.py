"""Check source receipts as data. Never import or execute a vendor module."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import subprocess

ROOT = Path(__file__).resolve().parent
PINS = {
    "damm-v2": "5398b5c7c534de014091132da37c6478cce671a8",
    "cp-amm-sdk": "7ba4162ed925c609b6737010ecd73835edf7b2cd",
    "squads": "af94153ff77a28b6effe46b9c94baaa93742b48c",
}
DBC_PIN = "91e696eef6a3764157220f6c104f079b7830fc04"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def git(cache, *args):
    return subprocess.check_output(["git", "--git-dir", str(cache), *args])


def contained(root, value):
    p = PurePosixPath(value)
    if p.is_absolute() or ".." in p.parts or not p.parts:
        raise ValueError("unsafe receipt path")
    result = root.joinpath(*p.parts)
    if not result.resolve().is_relative_to(root.resolve()):
        raise ValueError("receipt escapes root")
    return result


def verify(root=ROOT, cache_root=None, dbc_cache=None):
    data = json.loads((root / "SOURCE-EVIDENCE.json").read_text())
    repos = {r["name"]: r for r in data["repositories"]}
    if len(data["repositories"]) != 3 or {k: v["commit"] for k, v in repos.items()} != PINS:
        raise ValueError("source pins differ")
    sources = data["sources"]
    if len(sources) != 16 or len({(s["repository"], s["source"]) for s in sources}) != 16:
        raise ValueError("source inventory differs")
    count = 0
    for s in sources:
        name = s["repository"]
        contained(root, s["source"])
        if name not in PINS:
            raise ValueError("unknown repository")
        raw = None
        if cache_root is not None:
            cache = Path(cache_root) / name
            if git(cache, "rev-parse", PINS[name] + "^{tree}").decode().strip() != repos[name]["tree"]:
                raise ValueError("tree mismatch")
            raw = git(cache, "show", PINS[name] + ":" + s["source"])
            blob = git(cache, "rev-parse", PINS[name] + ":" + s["source"]).decode().strip()
            if digest(raw) != s["source_sha256"] or len(raw) != s["source_bytes"] or blob != s["git_blob_sha1"]:
                raise ValueError("full source mismatch")
        for e in s["excerpts"]:
            count += 1
            start, end = e["lines"]
            if type(start) is not int or type(end) is not int or not 1 <= start <= end:
                raise ValueError("invalid line range")
            payload = contained(root, e["local"]).read_bytes()
            if len(payload) != e["bytes"] or digest(payload) != e["sha256"]:
                raise ValueError("excerpt mismatch")
            if len(payload.splitlines()) != end - start + 1:
                raise ValueError("excerpt range mismatch")
            if raw is not None and payload != b"".join(raw.splitlines(keepends=True)[start - 1:end]):
                raise ValueError("excerpt not from pinned source")
    if count != 28:
        raise ValueError("excerpt inventory differs")
    comparison = json.loads((root / "DBC-INTERFACE-COMPARISON.json").read_text())
    records = comparison["records"]
    if len(records) != 2 or [r["commit"] for r in records] != [DBC_PIN, PINS["cp-amm-sdk"]]:
        raise ValueError("IDL pins differ")
    if not comparison["selected_instruction_records_equal"] or not comparison["whole_idl_bytes_hash_equal"]:
        raise ValueError("saved equality claim differs")
    if records[0]["selected_instructions"] != records[1]["selected_instructions"] or records[0]["source_sha256"] != records[1]["source_sha256"]:
        raise ValueError("IDL records differ")
    if len(records[0]["selected_instructions"]) != 6:
        raise ValueError("IDL instruction count differs")
    if dbc_cache is not None:
        if cache_root is None:
            raise ValueError("SDK cache also required")
        for r, cache in zip(records, [Path(dbc_cache), Path(cache_root) / "cp-amm-sdk"]):
            raw = git(cache, "show", r["commit"] + ":" + r["source"])
            j = json.loads(raw)
            names = {i["name"] for i in records[0]["selected_instructions"]}
            selected = [i for i in j["instructions"] if i["name"] in names]
            blob = git(cache, "rev-parse", r["commit"] + ":" + r["source"]).decode().strip()
            if digest(raw) != r["source_sha256"] or blob != r["git_blob_sha1"] or selected != r["selected_instructions"] or j.get("metadata") != r["metadata"] or j.get("address") != r["address_claim_in_source_not_deployment_proof"]:
                raise ValueError("IDL full-source mismatch")
    return {"source_files": 16, "excerpts": count, "selected_idl_records": 6,
            "full_git_sources_checked": cache_root is not None,
            "both_full_idls_checked": dbc_cache is not None,
            "vendor_code_executed": False, "deployment_verified": False}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--cache-root", type=Path)
    parser.add_argument("--dbc-cache", type=Path)
    args = parser.parse_args()
    print(json.dumps(verify(cache_root=args.cache_root, dbc_cache=args.dbc_cache), indent=2))
