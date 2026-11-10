import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

# Always serve the project folder this script lives in, whatever folder it was started from.
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class NoCache(SimpleHTTPRequestHandler):
    def end_headers(self):
        if not self.path.startswith('/img/'):
            self.send_header('Cache-Control', 'no-store')
        super().end_headers()


ThreadingHTTPServer(('127.0.0.1', int(os.environ.get('PORT', '8124'))), partial(NoCache, directory=ROOT)).serve_forever()
