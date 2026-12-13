"""Fixed owner-only operation metadata/FIFO helpers; never serialize a token."""
import hashlib
import json
import os
from pathlib import Path
import stat


def require(ok, label):
    if not ok: raise ValueError(label)


def mkdir_private(path):
    path = Path(path)
    if not path.exists(): path.mkdir(mode=0o700)
    return private_directory(path)


def private_directory(path):
    path = Path(path)
    value = path.lstat()
    require(stat.S_ISDIR(value.st_mode) and stat.S_IMODE(value.st_mode) == 0o700 and value.st_uid == os.getuid(),
            'Untrusted private directory')
    return (value.st_dev, value.st_ino)


def private_json(path, value):
    data = json.dumps(value, sort_keys=True, separators=(',', ':')).encode() + b'\n'
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    with os.fdopen(fd, 'wb') as out:
        out.write(data); out.flush(); os.fsync(out.fileno())
    directory = os.open(Path(path).parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try: os.fsync(directory)
    finally: os.close(directory)
    meta = Path(path).lstat()
    return (meta.st_dev, meta.st_ino)


def read_json(path, maximum=65536):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    with os.fdopen(fd, 'rb') as data:
        value = os.fstat(data.fileno())
        require(stat.S_ISREG(value.st_mode) and stat.S_IMODE(value.st_mode) == 0o600 and value.st_uid == os.getuid()
                and value.st_size <= maximum, 'Untrusted owner metadata')
        raw = data.read(maximum + 1)
        require(len(raw) == value.st_size and len(raw) <= maximum, 'Metadata changed or oversized')
        return json.loads(raw)


def unlink_exact(path, identity, fifo=False):
    meta = Path(path).lstat()
    require((meta.st_dev, meta.st_ino) == identity and
            (stat.S_ISFIFO(meta.st_mode) if fifo else stat.S_ISREG(meta.st_mode)), 'Cleanup identity changed')
    Path(path).unlink()


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()
