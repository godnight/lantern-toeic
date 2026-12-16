"""Synthetic time and synthetic HiLog only. Never starts HDC."""
from datetime import datetime,timedelta
import json,unittest
import startup_marks as p

PID=8123
BASE=datetime(2026,12,15,18,50,33,123000)
def wall(t):return t.strftime('%Y-%m-%d_%H:%M:%S.%f')+'000'
def row(at,text,pid=PID,tag=p.TAG,domain="A01001",prefix="com.lant...toeic/"):
    return f"{at.strftime('%m-%d %H:%M:%S.%f')[:-3]}  {pid} {pid} I {domain}/{prefix}{tag}: {text}"
def pair(created=160,elapsed=1425,base=BASE,**kw):
    first=base+timedelta(milliseconds=created)
    return row(first,'created',**kw)+'\r\n'+row(first+timedelta(milliseconds=elapsed),'today_ms='+str(elapsed),**kw)
def get(raw,base=BASE,host=205):
    return p.result(PID,base,base+timedelta(milliseconds=65),base+timedelta(seconds=35),host,35150,raw,35000)
class Fake:
    def __init__(self,*responses):
        self.t=0
        self.started=False
        self.responses=list(responses) or [pair()]
        self.old=314
        self.calls=[]
        self.hot=False
        self.focus=True
    def clock(self):return int(self.t*1000000)
    def sleep(self,s):self.t+=s*1000
    def pid(self,app):
        if app!=p.APP:raise AssertionError()
        return PID if self.started or self.hot else None
    def previous_pid(self):return self.old
    def idle_unlocked_launcher(self):return True
    def focused_unlocked(self,app):return self.focus and app==p.APP
    def confirmed(self,app,version):return app==p.APP and version==30000
    def sh(self,*args):
        self.calls.append(args)
        if args==(p.CLOCKS[0],):
            s=wall(BASE+timedelta(milliseconds=self.t))
            self.t+=105
            return s
        if args==(p.CLOCKS[0]+'; '+p.AA+'; '+p.CLOCKS[0],):
            if self.started:raise AssertionError()
            self.started=True
            self.t=310
            return '\n'.join((wall(BASE),'start ability successfully.',wall(BASE+timedelta(milliseconds=65))))
        if args==('hilog','-x','-P','8123','-T','LANTERN_START') and self.started and self.t>3500:
            self.t+=115
            return self.responses.pop(0)
        raise AssertionError()
    def run(self):return p.run_once(self,version_code=30000,clock=self.clock,wait=self.sleep)
class Marks(unittest.TestCase):
    def test_exact_query_distinct_clock_domains(self):
        f=Fake()
        out=f.run()
        self.assertTrue(out['validPair'],out)
        self.assertEqual(out['hostAaWrappedRoundTripMs'],205)
        self.assertEqual(out['deviceAaBracketMs'],65)
        self.assertEqual(out['preAaDateToCreatedLogMs'],160)
        self.assertEqual(out['createdToTodayMonotonicMs'],1425)
        self.assertEqual(out['preAaDateToTodayLogMs'],1585)
        self.assertEqual(out['hostLaunchToTodayLogConservativeUpperMs'],1729)
        self.assertEqual(out['twoSecondEvidence'],'UPPER_BOUND_WITHIN_2S')
        self.assertEqual([a for a in f.calls if 'hilog' in a],[('hilog','-x','-P','8123','-T','LANTERN_START')])
    def test_wrong_build_never_launches(self):
        f=Fake()
        for code in (29999, '30000', None, True):
            self.assertFalse(p.run_once(f,version_code=code)['launchAttempted'])
        self.assertEqual(f.calls,[])
    def test_no_prefix(self):
        self.assertTrue(get(pair(prefix=''))['validPair'])
    def test_crossover(self):
        start=datetime(2026,12,31,23,59,59,760000)
        self.assertEqual(get(pair(base=start),start)['preAaDateToTodayLogMs'],1585)
    def test_no_cold_reuse(self):
        f=Fake();f.hot=True
        self.assertFalse(f.run()['launchAttempted'])
        self.assertFalse(any('hilog' in a for a in f.calls))
        f=Fake();f.old=PID
        self.assertFalse(f.run()['validPair'])
        self.assertFalse(any('hilog' in a for a in f.calls))
    def test_lost_focus(self):
        f=Fake();f.focus=False
        self.assertFalse(f.run()['validPair'])
        self.assertFalse(any('hilog' in a for a in f.calls))
    def test_suppress_noise_and_prestart_rows(self):
        junk=[pair(pid=81234),pair(tag='LANTERN_START_MORE'),pair(domain='A01002'),pair(base=BASE-timedelta(minutes=5)),
              row(BASE,'today_ms=23 privateSentinel'),row(BASE,'otherMsg')]
        out=get('\n'.join(junk+[pair()]))
        self.assertEqual(out['createdToTodayMonotonicMs'],1425)
        self.assertNotIn('privateSentinel',json.dumps(out))
        for text in junk:
            with self.assertRaises(p.NoMeasure):get(text)
    def test_reject_duplicate(self):
        f=Fake(pair()+'\n'+pair(),pair())
        self.assertFalse(f.run()['validPair'])
        self.assertEqual(len(f.responses),1)
    def test_bounded_retry_missing(self):
        created=pair().splitlines()[0]
        f=Fake(created,pair());self.assertTrue(f.run()['validPair'])
        self.assertEqual(sum(p.AA in c[0] for c in f.calls),1)
        self.assertEqual(sum('hilog' in c for c in f.calls),2)
        f=Fake(created,created)
        self.assertFalse(f.run()['validPair'])
    def test_bad_duration_or_order(self):
        for raw in (pair(elapsed=30000),pair().replace('1425','-1'),pair().replace('1425','1300'),'\n'.join(reversed(pair().splitlines()))):
            with self.assertRaises(p.NoMeasure):get(raw)
    def test_clock_loss(self):
        with self.assertRaises(p.NoMeasure):get(pair(),host=10)
        with self.assertRaises(p.NoMeasure):p.stamp('2026-12-15_22:23:53.%N')
        with self.assertRaises(p.NoMeasure):p.result(PID,BASE,BASE,BASE+timedelta(seconds=2),200,4600,pair(),4300)
    def test_thresholds(self):
        self.assertEqual(get(pair(elapsed=1830))['twoSecondEvidence'],'TOTAL_NOT_PROVEN_WITHIN_2S')
        self.assertEqual(get(pair(elapsed=2100))['twoSecondEvidence'],'CREATE_TO_ACTION_OVER_2S')
        self.assertEqual(get(pair(elapsed=1999))['twoSecondEvidence'],'TOTAL_NOT_PROVEN_WITHIN_2S')
    def test_numeric_pid_only(self):
        for value in ('8123',0,-1,True,'8123 -T other'):
            with self.assertRaises(p.NoMeasure):p.query(value)
    def test_marker_and_wall_not_cherry_picked(self):
        raw=pair(created=2,elapsed=1980).replace('today_ms=1980','today_ms=2001')
        self.assertEqual(get(raw,host=65)['twoSecondEvidence'],'CREATE_TO_ACTION_OVER_2S')
if __name__=='__main__':unittest.main()
