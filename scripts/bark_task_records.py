"""CONTROL-owned number-to-Issue index and verified inbox. Not a task scheduler.

GitHub Issues remain the task authority. This index allocates human numbers once,
retains operation IDs across interruptions and publishes no credentials or code.
Run from CONTROL's protected state directory, never from worker sandboxes.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import os

import bark_handoff as handoff


def connect(path):
    path = Path(path)
    if path.is_symlink():
        raise ValueError('State path cannot be a symlink')
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_CREAT | os.O_RDWR, 0o600)
    os.close(fd)
    db = sqlite3.connect(path, timeout=30)
    db.execute('PRAGMA foreign_keys=ON')
    db.execute('PRAGMA synchronous=FULL')
    db.executescript('''
      CREATE TABLE IF NOT EXISTS numbers(
        number INTEGER PRIMARY KEY AUTOINCREMENT,
        operation TEXT UNIQUE NOT NULL,
        issue_url TEXT UNIQUE NOT NULL,
        title TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS inbox(
        number INTEGER NOT NULL REFERENCES numbers(number),
        manifest_sha256 TEXT NOT NULL,
        snapshot TEXT NOT NULL,
        PRIMARY KEY(number, manifest_sha256));
    ''')
    return db


def allocate(path, operation, issue_url, title):
    handoff.require(isinstance(operation,str) and re.fullmatch(r'[a-zA-Z0-9._-]{8,100}',operation), 'Invalid operation ID')
    handoff.require(re.fullmatch(r'https://github.com/cffbarkman-oss/BLOOM/issues/[1-9][0-9]*',issue_url), 'Invalid canonical Issue URL')
    handoff.require(isinstance(title,str) and title.strip(), 'Missing title')
    db = connect(path)
    try:
        db.execute('BEGIN IMMEDIATE')
        old = db.execute('SELECT number,issue_url,title FROM numbers WHERE operation=?',(operation,)).fetchone()
        if old:
            handoff.require(old[1:]==(issue_url,title), 'Operation replay changed its input')
            number = old[0]
        else:
            handoff.require(not db.execute('SELECT 1 FROM numbers WHERE issue_url=?',(issue_url,)).fetchone(), 'Issue already has a task number')
            number = db.execute('INSERT INTO numbers(operation,issue_url,title) VALUES(?,?,?)',(operation,issue_url,title)).lastrowid
        db.commit()
        return {'id':f'{number:03d}','title':title,'issue_url':issue_url}
    finally:
        db.close()


def submit(path, snapshot, register, task_id, expected_digest, current_base):
    tasks = handoff.check_tasks(register)
    handoff.require(register['version']==3 and task_id in tasks, 'Current task contract required')
    task = tasks[task_id]
    # The digest must come from the current Issue/CONTROL intake receipt.
    handoff.validate_submission(snapshot,task,expected_digest,current_base)
    db = connect(path)
    try:
        db.execute('BEGIN IMMEDIATE')
        row=db.execute('SELECT issue_url FROM numbers WHERE number=?',(int(task_id),)).fetchone()
        handoff.require(row and row[0]==task['issue_url'], 'Task number/Issue binding mismatch')
        location=str(Path(snapshot).resolve())
        previous=db.execute('SELECT snapshot FROM inbox WHERE number=? AND manifest_sha256=?',(int(task_id),expected_digest)).fetchone()
        handoff.require(not previous or previous[0]==location, 'Submission replay changed its location')
        db.execute('INSERT OR IGNORE INTO inbox VALUES(?,?,?)',(int(task_id),expected_digest,location))
        db.commit()
        return {'task_id':task_id,'issue_url':task['issue_url'],'manifest_sha256':expected_digest,
                'snapshot':location,'github_status_update':'MANUAL_OWNER_OR_CONTROL_REQUIRED',
                'intake':'verified integrity; not implementation acceptance'}
    finally:
        db.close()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state',required=True)
    sub=parser.add_subparsers(dest='command',required=True)
    alloc=sub.add_parser('allocate');alloc.add_argument('operation');alloc.add_argument('issue_url');alloc.add_argument('title')
    put=sub.add_parser('submit')
    for arg in ['snapshot','register','task_id','expected_digest','current_base']:put.add_argument(arg)
    listing=sub.add_parser('inbox')
    args=parser.parse_args()
    if args.command=='allocate':result=allocate(args.state,args.operation,args.issue_url,args.title)
    elif args.command=='submit':result=submit(args.state,args.snapshot,json.loads(Path(args.register).read_text()),args.task_id,args.expected_digest,args.current_base)
    else:
        # Read-only listing must never initialize or migrate state.
        db=sqlite3.connect(Path(args.state).resolve().as_uri()+'?mode=ro',uri=True)
        try:result=[{'id':f'{r[0]:03d}','issue_url':r[1],'manifest_sha256':r[2],'snapshot':r[3]} for r in db.execute('SELECT n.number,n.issue_url,i.manifest_sha256,i.snapshot FROM inbox i JOIN numbers n ON n.number=i.number ORDER BY n.number')]
        finally:db.close()
    print(json.dumps(result,indent=2))

if __name__=='__main__':main()
