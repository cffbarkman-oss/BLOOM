"""One-shot read-only kernel exit observation for two known Task002 PIDs.

No signals, launches, retries, task mutation, credentials or model calls.
NOTE_EXITSTATUS is documented in the installed Apple SDK sys/event.h and XNU.
"""
from pathlib import Path
import json,os,select,subprocess,sys
WORK=Path(__file__).resolve().parent
sys.path.insert(0,str(WORK/'migration/scripts'))
import bark_native_recovery as r
PIDS={37742:'native',37865:'gate'}
OUT=r.STATE/'phase1-existing-session-reconciliation-20261103'
EXITSTATUS=0x04000000

def main():
    OUT.mkdir(mode=0o700,exist_ok=False)
    table=r.process_table()
    ready=r.load(r.stage(r.OP1)/'GATE-READY.json')
    assert ready['gate_pid']==37865 and ready['gate_pgid']==table[37865]['pgid']
    assert table[37742]['pgid']==37742 and 37865 in r.descendants(table,37742)
    identities={pid:r.process_identity(pid) for pid in PIDS}
    q=select.kqueue()
    try:
        changes=[select.kevent(pid,filter=select.KQ_FILTER_PROC,
          flags=select.KQ_EV_ADD|select.KQ_EV_ENABLE|select.KQ_EV_ONESHOT,
          fflags=select.KQ_NOTE_EXIT|EXITSTATUS) for pid in PIDS]
        q.control(changes,0,0)
        assert all(r.process_identity(pid)==text for pid,text in identities.items())
        r.record(OUT,'WATCHER-READY.json',{'utc':r.utc(),'watcher_pid':os.getpid(),
          'purpose':'Read-only kernel exit-status observation before any operator signal',
          'pids':PIDS,'identities':identities,'registered_fflags':select.KQ_NOTE_EXIT|EXITSTATUS,
          'sdk_reference':'sys/event.h NOTE_EXITSTATUS; allowed to signal own target',
          'actual_signal_sent':False,'V2_active':False})
        observed={}
        while len(observed)<len(PIDS):
            for event in q.control(None,2,1):
                assert event.ident in PIDS and event.ident not in observed
                assert event.filter==select.KQ_FILTER_PROC and not event.flags&select.KQ_EV_ERROR
                assert event.fflags&select.KQ_NOTE_EXIT and event.fflags&EXITSTATUS
                result={'utc':r.utc(),'pid':event.ident,'role':PIDS[event.ident],
                  'source':'macOS EVFILT_PROC NOTE_EXIT|NOTE_EXITSTATUS registered before exit',
                  'filter':event.filter,'flags':event.flags,'fflags':event.fflags,
                  'raw_wait_status':event.data,'exit_code':os.waitstatus_to_exitcode(event.data),
                  'parent_waitpid_claimed':False,'V2_active':False}
                r.record(OUT,'KERNEL-EXIT-'+str(event.ident)+'.json',result)
                observed[event.ident]=result
        r.record(OUT,'WATCHER-COMPLETE.json',{'utc':r.utc(),'observed':observed,
          'signals_or_model_calls':False,'V2_active':False})
        print(json.dumps({'observed_exit_codes':{pid:v['exit_code'] for pid,v in observed.items()},'V2_active':False}))
    except BaseException as error:
        r.record(OUT,'WATCHER-FAILED.json',{'utc':r.utc(),'error_class':type(error).__name__,
          'outcome':'Unknown outcomes remain blocked; no signal or retry','V2_active':False})
        raise
    finally:q.close()

if __name__=='__main__':main()
