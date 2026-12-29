from pathlib import Path
import hashlib, sys
p = Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).with_name('TSD_EOIR_Rev26_candidate.html')
expected = '8695df06083d32031dd53d52e2e1d1518937daf234d73dc0739bb213c70aaf2a'
if not p.is_file():
    sys.exit('BLOCKED: candidate missing; no tests credited')
actual = hashlib.sha256(p.read_bytes()).hexdigest()
if actual != expected:
    sys.exit('BLOCKED: SHA256 mismatch: '+actual)
print('PASS: candidate integrity only; browser tests remain unverified')
