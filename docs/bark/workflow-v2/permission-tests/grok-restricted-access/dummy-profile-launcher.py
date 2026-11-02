"""Dummy-only compatibility adapter. Refuses every real credential."""
import os
from pathlib import Path
import sys

BASE = Path('/workspace/bark-migration/grok-mcp-pilot')
PROFILES = {
    'core': ('BARK_PILOT_CORE_DUMMY', 'DUMMY_INVALID_TOKEN_CORE_000',
             ['stdio', '--read-only', '--toolsets=context,repos,issues,pull_requests']),
    'research': ('BARK_PILOT_RESEARCH_DUMMY', 'DUMMY_INVALID_TOKEN_RESEARCH_000',
                 ['stdio', '--tools=get_me,get_file_contents,get_commit,list_branches,create_branch,create_or_update_file,push_files']),
}


def child_plan(profile, binary, home, parent_env):
    if profile not in PROFILES:
        raise ValueError('Unknown dummy profile')
    variable, expected, arguments = PROFILES[profile]
    if parent_env.get(variable) != expected:
        raise ValueError('Required non-secret dummy value missing or incorrect; real credentials refused')
    environment = {
        'PATH': '/usr/bin:/bin',
        'HOME': home,
        'LANG': 'C.UTF-8',
        'GITHUB_PERSONAL_ACCESS_TOKEN': expected,
    }
    return [binary, *arguments], environment


def main():
    if len(sys.argv) != 4:
        raise ValueError('Usage: dummy-profile-launcher.py core|research BINARY EMPTY_HOME')
    profile, raw_binary, raw_home = sys.argv[1:]
    binary, home = Path(raw_binary).resolve(strict=True), Path(raw_home).resolve(strict=True)
    if not binary.is_relative_to(BASE) or not home.is_relative_to(BASE):
        raise ValueError('Pilot binary and empty HOME must remain inside the approved pilot directory')
    if not binary.is_file() or not os.access(binary, os.X_OK):
        raise ValueError('Pilot binary is not executable')
    if not home.is_dir() or any(home.iterdir()):
        raise ValueError('A separate empty pilot HOME is required')
    arguments, environment = child_plan(profile, str(binary), str(home), os.environ)
    # Replace this process; retain stdio for MCP and pass no parent credentials.
    os.execve(str(binary), arguments, environment)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError):
        # No paths, environment values or exception details in error output.
        print('Dummy pilot launcher refused configuration; no credential values emitted.', file=sys.stderr)
        sys.exit(2)
