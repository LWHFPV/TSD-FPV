"""TSD forest Rev12 PC bridge. Local logs and API key stay in the PC converter.
Bind only to loopback; no filesystem service, no remote commands, no public listener.
"""
import argparse, getpass, http.server, pathlib, re, secrets, shutil, subprocess, tempfile, threading, time, webbrowser
ROOT=pathlib.Path(__file__).resolve().parent
ORIGIN='https://lwhfpv.github.io'
PAGE=ORIGIN+'/TSD-FPV/forest-patrol-planning.html'
PORT=18769
MAX=64*1024*1024

def classify(stderr):
    s=(stderr or b'').lower()
    if b'keychain' in s or b'apikeyerror' in s:return 'DJI 인증/키체인 요청 실패. 키와 인터넷을 확인하세요. 반복 변환은 중단했습니다.'
    return 'DJI 분석기 변환 실패. 원본은 변경하지 않았습니다.'
def convert(data,key,exe,run=subprocess.run):
    if not exe:raise ValueError('기존 dji-log.exe를 찾을 수 없습니다.')
    if not re.fullmatch(r'[A-Za-z0-9_-]{10,128}',key):raise ValueError('인증키 입력 형식을 확인하세요.')
    if not 103<=len(data)<=MAX:raise ValueError('TXT 파일 크기 오류')
    with tempfile.TemporaryDirectory(prefix='tsd-forest-') as td:
        source=pathlib.Path(td)/'flight.txt';target=pathlib.Path(td)/'frames.csv';source.write_bytes(data)
        try:r=run([str(exe),str(source),'-a',key,'-c',str(target)],stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=90,check=False,shell=False,cwd=td)
        except subprocess.TimeoutExpired:raise ValueError('DJI 변환 제한시간 초과. 원본은 변경하지 않았습니다.') from None
        except OSError:raise ValueError('기존 DJI 분석기를 실행할 수 없습니다.') from None
        if r.returncode:raise ValueError(classify(r.stderr))
        if not target.is_file() or not 0<target.stat().st_size<=MAX:raise ValueError('CSV 출력 미확보 또는 크기 초과')
        out=target.read_bytes()
        if b'OSD.latitude' not in out[:65536] or b'OSD.longitude' not in out[:65536] or b'OSD.flyTime' not in out[:65536]:raise ValueError('상세 CSV 구조 확인 실패')
        return out

class State:
    def __init__(self,exe,key,port=PORT,converter=convert):
        self.exe,self.key,self.port,self.converter=exe,key,port,converter
        self.token=secrets.token_urlsafe(32)
        self.lock=threading.Lock()
        self.count=0
        self.last=0

def handler(state):
    class Handler(http.server.BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            self.connection.settimeout(20)
        def log_message(self,*args):
            pass
        def allowed(self):
            return self.headers.get('Host')==f'127.0.0.1:{state.port}' and self.headers.get('Origin')==ORIGIN and self.path=='/api/convert'
        def send(self,status,data=b'',content_type='text/plain; charset=utf-8',cors=False,preflight=False):
            self.send_response(status)
            if cors:
                self.send_header('Access-Control-Allow-Origin',ORIGIN)
                self.send_header('Vary','Origin')
            if preflight:
                self.send_header('Access-Control-Allow-Methods','POST')
                self.send_header('Access-Control-Allow-Headers','Content-Type, X-TSD-Token')
                self.send_header('Access-Control-Max-Age','0')
            self.send_header('Content-Type',content_type)
            self.send_header('Content-Length',str(len(data)))
            self.send_header('Cache-Control','no-store')
            self.send_header('X-Content-Type-Options','nosniff')
            self.send_header('Connection','close')
            self.end_headers()
            self.close_connection=True
            if data:
                try:self.wfile.write(data)
                except (BrokenPipeError,ConnectionResetError,OSError):pass
        def do_OPTIONS(self):
            if not self.allowed() or self.headers.get('Access-Control-Request-Method')!='POST':
                return self.send(403,b'Forbidden')
            names={x.strip().lower() for x in self.headers.get('Access-Control-Request-Headers','').split(',') if x.strip()}
            if not names.issubset({'content-type','x-tsd-token'}) or 'x-tsd-token' not in names:
                return self.send(403,b'Forbidden')
            return self.send(204,cors=True,preflight=True)
        def do_GET(self):return self.send(404,b'Not found')
        def do_POST(self):
            if not self.allowed():return self.send(403,b'Forbidden')
            reply=lambda status,data,kind='text/plain; charset=utf-8':self.send(status,data,kind,cors=True)
            if not secrets.compare_digest(self.headers.get('X-TSD-Token',''),state.token):
                return reply(403,'PC 연결 세션이 종료되었습니다. 연결 프로그램을 다시 실행하세요.'.encode())
            if self.headers.get('Content-Type')!='application/octet-stream' or self.headers.get('Transfer-Encoding'):
                return reply(415,b'Unsupported')
            try:n=int(self.headers.get('Content-Length','0'))
            except ValueError:return reply(400,b'Invalid length')
            if not 103<=n<=MAX:return reply(413,b'Invalid length')
            if not state.lock.acquire(False):return reply(429,'변환 진행 중'.encode())
            try:
                if state.count>=30:return reply(429,'세션 변환 횟수 30회 제한'.encode())
                try:data=self.rfile.read(n)
                except (TimeoutError,OSError):return reply(400,b'Incomplete')
                if len(data)!=n:return reply(400,b'Incomplete')
                if state.count and time.monotonic()-state.last<15:time.sleep(15-(time.monotonic()-state.last))
                state.count+=1;state.last=time.monotonic()
                try:out=state.converter(data,state.key,state.exe)
                except ValueError as e:return reply(422,str(e).encode())
                except Exception:return reply(500,'PC 변환 실패'.encode())
                return reply(200,out,'text/csv; charset=utf-8')
            finally:state.lock.release()
    return Handler

def main():
    p=argparse.ArgumentParser();p.add_argument('--exe');p.add_argument('--no-browser',action='store_true');a=p.parse_args()
    exe=pathlib.Path(a.exe).expanduser() if a.exe else ROOT/'dji-log.exe'
    if not exe.is_file():
        found=shutil.which('dji-log.exe')
        if found:exe=pathlib.Path(found)
        else:
            print('기존 dji-log.exe를 이 프로그램과 같은 폴더에 두고 다시 시작하세요.')
            return 1
    print('TSD 산림예찰 촬영계획 · Rev12 PC 연결 프로그램')
    print('DJI 인증키는 이 창에서만 입력합니다. 홈페이지에 전송·저장하지 않습니다.')
    key=getpass.getpass('DJI API Key: ').strip()
    if not re.fullmatch(r'[A-Za-z0-9_-]{10,128}',key):
        print('인증키 형식 확인 필요');return 1
    state=State(exe.resolve(),key)
    try:server=http.server.ThreadingHTTPServer(('127.0.0.1',PORT),handler(state))
    except OSError:print('연결 포트 사용 중. 기존 PC 연결 프로그램을 종료한 후 실행하세요.');return 1
    url=PAGE+'#tsd-bridge='+state.token
    print('연결 준비 완료. 열리는 산림예찰 페이지에서 TXT 파일을 선택하세요.')
    print('브라우저가 로컬 네트워크 접근 허용을 묻는 경우 허용하세요. 이 창을 닫으면 연결 종료.')
    if a.no_browser:print('브라우저 연결 주소: '+url)
    else:
        try:
            if not webbrowser.open(url):print('브라우저 연결 주소: '+url)
        except Exception:print('브라우저 연결 주소: '+url)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:server.server_close()
    return 0
if __name__=='__main__':raise SystemExit(main())
