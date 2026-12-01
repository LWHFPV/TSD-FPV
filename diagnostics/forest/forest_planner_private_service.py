"""Authenticated loopback origin for a separate HTTPS gateway. Not public deployment."""
import argparse
import hmac
import os
from forest_planner_review_server import ReviewServer, Handler

class PrivateHandler(Handler):
    def log_message(self, format, *args):
        # Do not persist request coordinates, headers or credentials.
        return
    def authorize(self):
        supplied=self.headers.get("Authorization","")
        expected="Bearer "+self.server.service_token
        if not hmac.compare_digest(supplied.encode("utf-8"),expected.encode("utf-8")):
            self.error_json(401,"SERVICE_AUTH_REQUIRED")
            return False
        return True
    def trusted_host(self):
        return self.headers.get("Host") == self.server.origin.removeprefix("http://")
    def do_GET(self):
        if not self.authorize():return
        if self.path!="/api/forest-planner/health":
            return self.error_json(404,"NOT_FOUND")
        return super().do_GET()
    def do_POST(self):
        if not self.authorize():return
        # Authenticate the private gateway before supplying the inherited local-origin contract.
        if self.headers.get("Origin") is not None:
            return self.error_json(403,"DIRECT_BROWSER_ORIGIN_REJECTED")
        self.headers["Origin"]=self.server.origin
        return super().do_POST()

class PrivateService(ReviewServer):
    def __init__(self,port,archive,token,timeout_s=100):
        if not isinstance(token,str) or len(token)<32 or len(token)>256 or not token.isascii() or any(c.isspace() for c in token):
            raise ValueError("INVALID_SERVICE_TOKEN")
        super().__init__(port,archive,timeout_s=timeout_s)
        self.service_token=token
        self.RequestHandlerClass=PrivateHandler

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("archive")
    p.add_argument("--port",type=int,default=8766)
    args=p.parse_args()
    with PrivateService(args.port,args.archive,os.environ.get("FOREST_SERVICE_TOKEN","")) as server:
        print("Private archived replay origin on "+server.origin,flush=True)
        server.serve_forever()
