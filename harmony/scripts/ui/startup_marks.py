"""Harmony cold-start measurement. Pure parser + injected port. No HDC imports or live CLI."""
from datetime import datetime, timedelta
import math
import re
import time

APP="com.lantern.toeic"
TAG="LANTERN_START"
AA="aa start -a EntryAbility -b "+APP
CLOCKS=("date +%Y-%m-%d_%H:%M:%S.%N","date +%Y-%m-%d_%H:%M:%S.%3N")
# HiLog's default time display is local (month/day, no year). Only consider app-domain info rows.
STAMP=re.compile(r"(?P<dt>\d{4}-\d\d-\d\d_\d\d:\d\d:\d\d)\.(?P<sub>\d{3,9})",re.ASCII)
ROW=re.compile(
    r"^(?P<date>(?:\d{4}-)?\d\d-\d\d) (?P<tm>\d\d:\d\d:\d\d)\.(?P<frac>\d{3,9})\s+"
    r"(?P<pid>[1-9]\d{0,9})\s+[1-9]\d{0,9}\s+I\s+"
    r"A0*1001/(?:[\w.:\-…]+/)?LANTERN_START:\s+(?P<msg>created|today_ms=(?:0|[1-9][0-9]{0,4}))$",re.ASCII)
class NoMeasure(Exception):
    """Safe error enum only; never include transport output."""

def must(test,reason):
    if not test: raise NoMeasure(reason)

def stamp(text):
    m=STAMP.fullmatch(text.strip())
    must(m,'DEVICE_CLOCK_FORMAT')
    try:return datetime.strptime(m['dt'],'%Y-%m-%d_%H:%M:%S').replace(microsecond=int((m['sub']+'000000')[:6]))
    except ValueError:raise NoMeasure('DEVICE_CLOCK_INVALID') from None

def ms(d):return d.total_seconds()*1000

def log_time(m,origin):
    days=m['date']
    opts=[days] if len(days)==10 else [str(y)+'-'+days for y in (origin.year-1,origin.year,origin.year+1)]
    valid=[]
    for d in opts:
        try:valid.append(stamp(d+'_'+m['tm']+'.'+m['frac']))
        except NoMeasure:pass
    must(valid,'LOG_CLOCK_INVALID')
    return min(valid,key=lambda t:abs((t-origin).total_seconds()))

def query(pid):
    must(type(pid) is int and 0<pid<2**31,'PID_REQUIRED')
    return ('hilog','-x','-P',str(pid),'-T',TAG)

def select(rows,pid,begin,finish):
    query(pid)
    pairs=[]
    for row in rows.splitlines():
        m=ROW.fullmatch(row.strip())
        if not m or int(m['pid'])!=pid:continue
        date=log_time(m,begin)
        if date<begin-timedelta(milliseconds=1) or date>finish+timedelta(milliseconds=1):continue
        msg=m['msg']
        pairs.append((date, None if msg=='created' else int(msg[9:])))
    must(pairs,'NO_MATCHING_ROWS')
    must(len(pairs)==2,'MISSING_OR_DUPLICATE_MARK')
    (created,a),(ready,value)=pairs
    must(a is None and value is not None and created<=ready,'MARK_ORDER')
    must(0<=value<30000,'INVALID_DURATION')
    must(abs(ms(ready-created)-value)<=50,'CLOCK_OR_LOG_SKEW')
    return created,ready,value

def result(pid,begin,ack,finish,host_ack_ms,host_finish_ms,rows,host_before_finish_ms=0):
    # Device date pairs bracket the same aa command. No direct subtraction between host and phone clocks.
    aa_ms=ms(ack-begin)
    observed=ms(finish-begin)
    must(0<=aa_ms<=host_ack_ms+2 and 0<=host_ack_ms<=host_finish_ms,'AA_CLOCK_DISCONTINUITY')
    must(aa_ms<=observed<=host_finish_ms+2 and observed>=host_before_finish_ms-host_ack_ms-2 and observed<60000,'WINDOW_DISCONTINUITY')
    created,ready,value=select(rows,pid,begin,finish)
    pre=ms(created-begin)
    direct=ms(ready-begin)
    # Explicit upper allowance for timestamp truncation, and unassigned host time on either side of aa.
    outside=max(0,host_ack_ms-aa_ms)+2
    upper=math.ceil(max(direct,pre+value)+outside+2)
    return dict(
        kind='NEW_PROCESS',newPidBoundToApp=True,tag=TAG,validPair=True,
        hostAaWrappedRoundTripMs=round(host_ack_ms,2),
        deviceAaBracketMs=round(aa_ms,2),
        hostTimeOutsideAaBracketUpperMs=math.ceil(outside),
        preAaDateToCreatedLogMs=round(pre,2),createdToTodayMonotonicMs=value,
        preAaDateToTodayLogMs=round(direct,2),sumUsingCreatedLogApproxMs=round(pre+value,2),
        logSpanMinusMonotonicMs=round(ms(ready-created)-value,2),
        hostLaunchToTodayLogConservativeUpperMs=upper,
        twoSecondEvidence=('UPPER_BOUND_WITHIN_2S' if upper<=2000 else
          'CREATE_TO_ACTION_OVER_2S' if value>2000 else 'TOTAL_NOT_PROVEN_WITHIN_2S'),
        observedByHostMs=round(host_finish_ms,2),
        physicalTapTested=False,firstPixelTimeMeasured=False)

def choose_clock(sh):
    for cmd in CLOCKS:
        try:stamp(sh(cmd))
        except NoMeasure:continue
        return cmd
    raise NoMeasure('SUBSECOND_CLOCK_UNAVAILABLE')

def split_ack(text):
    lines=[s.strip() for s in text.splitlines() if s.strip()]
    must(len(lines)>=3 and any('start ability successfully' in s.lower() for s in lines[1:-1]),'NO_AA_SUCCESS')
    return stamp(lines[0]),stamp(lines[-1])

def run_once(port,*,version_code,clock=time.perf_counter_ns,wait=time.sleep):
    """Production adapter deliberately absent. Permit only one cold start per explicit caller request.
    port.pid(APP) must return positive int for exactly that app's main process, None only if proved absent.
    Port must bind a single authorized device for the whole sample. Never dump logs for diagnosis.
    """
    launched=False
    try:
        must(type(version_code) is int and version_code>0 and port.confirmed(APP,version_code) is True,'UNVERIFIED_TARGET')
        cmd=choose_clock(port.sh)
        old=port.previous_pid()
        must(old is None or type(old) is int and old>0,'BAD_OLD_PID')
        must(port.pid(APP) is None and port.idle_unlocked_launcher() is True,'NOT_COLD_OR_NOT_IDLE')
        t0=clock()
        launched=True
        reply=port.sh(cmd+'; '+AA+'; '+cmd)
        elapsed=lambda:(clock()-t0)/1_000_000
        host_ack=elapsed()
        begin,ack=split_ack(reply)
        # No dumpLayout, screen capture, PID polling, or diagnostic work in the target's first 3.5 s.
        wait(max(0,(3500-elapsed())/1000))
        pid=port.pid(APP)
        must(pid is not None and pid!=old,'NO_NEW_PID')
        args=query(pid)
        for delay in (0,3):
            if delay:wait(delay)
            must(port.pid(APP)==pid and port.focused_unlocked(APP) is True,'APP_NO_LONGER_FOREGROUND')
            raw=port.sh(*args)
            host_before_finish=elapsed()
            finish=stamp(port.sh(cmd))
            host_end=elapsed()
            must(port.pid(APP)==pid and port.focused_unlocked(APP) is True,'PID_OR_FOCUS_CHANGED')
            try:return result(pid,begin,ack,finish,host_ack,host_end,raw,host_before_finish)
            except NoMeasure as exc:
                if delay or str(exc) not in ('MISSING_OR_DUPLICATE_MARK','NO_MATCHING_ROWS'):raise
                # Never resolve ambiguous duplicates by cherry-picking the later pair.
                current=[m for r in raw.splitlines() if (m:=ROW.fullmatch(r.strip())) and int(m['pid'])==pid and begin-timedelta(milliseconds=1)<=log_time(m,begin)<=finish+timedelta(milliseconds=1)]
                must(len(current)<=1 and (not current or current[0]['msg']=='created'),'AMBIGUOUS_ROWS')
            finally:del raw
    except NoMeasure as exc:
        return dict(validPair=False,launchAttempted=launched,status='UNCONFIRMED',reason=str(exc) if re.fullmatch('[A-Z0-9_]{1,50}',str(exc)) else 'UNCLASSIFIED')
    except Exception:
        return dict(validPair=False,launchAttempted=launched,status='UNCONFIRMED',reason='TRANSPORT_OR_CLOCK_ERROR')
