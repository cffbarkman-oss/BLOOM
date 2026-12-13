"""Explicit entry point for the separately reconciled, one-shot PR19 operation."""
import sys
import bark_control_merge_pr19 as merge

if __name__=='__main__':
    try:merge.main()
    except (Exception,KeyboardInterrupt) as error:
        print('CONTROL reconciled PR19 merge stopped: '+type(error).__name__+
              '. Preserve diagnostics and do not rerun. No credential contents printed.',file=sys.stderr)
        raise SystemExit(1)
