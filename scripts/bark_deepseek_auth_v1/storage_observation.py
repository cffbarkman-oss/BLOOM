"""Finite postjoin exact-key observation of this operation's owned native home.

Reuses the existing descriptor-relative/no-follow/held-inode guard pattern.
No arbitrary-store search, path/content/key hash output, symlink/FIFO read, model,
network or process operation. A trusted credential parent calls this after join.
"""
import os
import stat

MAX_FILES = 4096
MAX_BYTES = 128 * 1024 * 1024
CHUNK = 65536


class Unknown(Exception): pass


def scan_owned_home(root, identity, secret, *, api=os, max_files=MAX_FILES, max_bytes=MAX_BYTES, chunk=CHUNK):
    """Counts only; matches dominate later uncertainty. Never persist source bytes."""
    result = {'status': 'UNKNOWN', 'files_checked': 0, 'bytes_checked': 0,
              'matched_files': 0, 'matched_name_entries': 0, 'unknown_entries': 0, 'scan_complete': False,
              'scope': 'Exact owned operation codex-home regular files after native join only'}
    owned = set(); entries = 0
    def require(ok):
        if not ok: raise Unknown()
    def signature(meta):
        return (meta.st_dev, meta.st_ino, meta.st_mode, meta.st_uid, meta.st_nlink,
                meta.st_size, meta.st_mtime_ns, meta.st_ctime_ns)
    def opening(path, flags, parent=None):
        fd = api.open(path, flags, dir_fd=parent) if parent is not None else api.open(path, flags)
        owned.add(fd)  # Retain before fstat/metadata callbacks.
        return fd
    def closing(fd):
        owned.remove(fd)  # Consume before close; never retry an uncertain reused FD.
        api.close(fd)
    def walk(directory, depth):
        nonlocal entries
        require(depth <= 16)
        before_directory = api.fstat(directory)
        require(stat.S_ISDIR(before_directory.st_mode) and before_directory.st_uid == api.getuid())
        with api.scandir(directory) as listing:
            for entry in listing:
                entries += 1; require(entries <= max_files * 2)
                name = entry.name
                require(type(name) is str and name not in ('', '.', '..') and '/' not in name and '\0' not in name)
                if secret in name.encode('utf-8'): result['matched_name_entries'] += 1
                before = api.stat(name, dir_fd=directory, follow_symlinks=False)
                require(before.st_dev == identity[0] and before.st_uid == api.getuid())
                if stat.S_ISDIR(before.st_mode):
                    fd = opening(name, api.O_RDONLY|api.O_DIRECTORY|api.O_NOFOLLOW|api.O_CLOEXEC, directory)
                    held = api.fstat(fd); require(signature(held) == signature(before))
                    walk(fd, depth+1)
                    require(signature(api.stat(name, dir_fd=directory, follow_symlinks=False)) == signature(held))
                    closing(fd)
                    continue
                # Never open a symlink, FIFO, socket, device, or multiply linked
                # regular file whose other alias may lie outside this owned home.
                require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1)
                require(result['files_checked'] < max_files and 0 <= before.st_size <= max_bytes-result['bytes_checked'])
                fd = opening(name, api.O_RDONLY|api.O_NONBLOCK|api.O_NOFOLLOW|api.O_CLOEXEC, directory)
                held = api.fstat(fd); require(signature(held) == signature(before))
                tail, matched, length = b'', False, 0
                while True:
                    raw = api.read(fd, min(chunk, max_bytes-result['bytes_checked']+1))
                    require(type(raw) is bytes)
                    if not raw: break
                    length += len(raw); result['bytes_checked'] += len(raw)
                    if secret in tail+raw and not matched:
                        result['matched_files'] += 1; matched = True
                    require(result['bytes_checked'] <= max_bytes)
                    tail = (tail+raw)[-(len(secret)-1):] if len(secret)>1 else b''
                result['files_checked'] += 1
                require(length == before.st_size and signature(api.fstat(fd)) == signature(before) and
                        signature(api.stat(name, dir_fd=directory, follow_symlinks=False)) == signature(before))
                closing(fd)
        require(signature(api.fstat(directory)) == signature(before_directory))
    try:
        require(type(secret) in (bytes, bytearray) and bool(secret) and identity is not None and
                type(max_files) is int and max_files > 0 and type(max_bytes) is int and max_bytes >= 0 and
                type(chunk) is int and chunk > 0)
        directory = opening(root, api.O_RDONLY|api.O_DIRECTORY|api.O_NOFOLLOW|api.O_CLOEXEC)
        meta = api.fstat(directory)
        require(stat.S_ISDIR(meta.st_mode) and stat.S_IMODE(meta.st_mode) == 0o700 and
                meta.st_uid == api.getuid() and (meta.st_dev,meta.st_ino) == tuple(identity))
        walk(directory, 0); closing(directory); result['scan_complete'] = True
    except BaseException as error:
        result['unknown_entries'] += 1
        result['reason_class'] = type(error).__name__  # No message, path, bytes or key hash.
    finally:
        for fd in tuple(owned):
            try: closing(fd)
            except BaseException as error:
                result['unknown_entries'] += 1; result['reason_class'] = type(error).__name__
    result['status'] = ('FAIL_LITERAL_KEY_FOUND' if result['matched_files'] or result['matched_name_entries'] else
                        'UNKNOWN' if result['unknown_entries'] else 'PASS_FINITE_ABSENCE')
    return result
