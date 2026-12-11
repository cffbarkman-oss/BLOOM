"""Launch the pinned official server with one securely inherited fine-grained PAT.

Never print or persist credentials. Repository permissions are verified separately
in GitHub and by bounded permission tests; token syntax is not permission proof.
"""
import hashlib
import os
from pathlib import Path
import re
import sys

BASE = Path('/workspace/bark-migration/grok-github-access')
BINARY_SHA256 = '13608f06cb754be101a87ea5ebeb9ed15e632d3f709ba3b3e5866f3fc7970c70'
PROFILES = {
    'core': ('BARK_GITHUB_CORE_READ_TOKEN',
             ['stdio', '--read-only', '--toolsets=context,repos,issues,pull_requests']),
    'research': ('BARK_GITHUB_RESEARCH_WRITE_TOKEN',
                 ['stdio', '--tools=get_me,get_file_contents,get_commit,list_branches,create_branch,create_or_update_file,push_files']),
}


def child_plan(profile, binary, home, parent_env):
    if profile not in PROFILES:
        raise ValueError('Unknown restricted profile')
    variable, arguments = PROFILES[profile]
    token = parent_env.get(variable, '')
    if not re.fullmatch(r'github_pat_[A-Za-z0-9_]{20,245}', token):
        raise ValueError('Missing or invalid fine-grained token; no fallback permitted')
    other_variable = PROFILES['research' if profile == 'core' else 'core'][0]
    if token == parent_env.get(other_variable):
        raise ValueError('Separate credentials required')
    environment = {
        'PATH': '/usr/bin:/bin',
        'HOME': home,
        'LANG': 'C.UTF-8',
        'GITHUB_PERSONAL_ACCESS_TOKEN': token,
    }
    return [binary, *arguments], environment


def main():
    if len(sys.argv) != 4:
        raise ValueError('Usage: restricted-profile-launcher.py core|research BINARY EMPTY_HOME')
    profile, raw_binary, raw_home = sys.argv[1:]
    binary, home = Path(raw_binary).resolve(strict=True), Path(raw_home).resolve(strict=True)
    if not binary.is_relative_to(BASE) or not home.is_relative_to(BASE):
        raise ValueError('Restricted paths must stay inside the approved directory')
    if not binary.is_file() or not os.access(binary, os.X_OK):
        raise ValueError('Pinned binary is not executable')
    if hashlib.sha256(binary.read_bytes()).hexdigest() != BINARY_SHA256:
        raise ValueError('Pinned binary digest mismatch')
    if not home.is_dir() or any(home.iterdir()):
        raise ValueError('A separate empty HOME is required')
    arguments, environment = child_plan(profile, str(binary), str(home), os.environ)
    os.execve(str(binary), arguments, environment)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError):
        print('Restricted launcher refused configuration; no credential values emitted.', file=sys.stderr)
        sys.exit(2)
