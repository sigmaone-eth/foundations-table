import os
import posixpath
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

# Always serve the project folder this script lives in, whatever folder it was started from.
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ALLOWED_EXACT = {'/', '/index.html', '/admin'}
ALLOWED_PREFIXES = ('/js/', '/data/', '/img/', '/admin/')


def is_allowed_path(raw_path):
    path = posixpath.normpath(unquote(urlsplit(raw_path).path))
    if not path.startswith('/'):
        return False
    parts = [p for p in path.split('/') if p]
    if any(p.startswith('.') or p == '..' for p in parts):
        return False
    if path in ALLOWED_EXACT:
        return True
    return any(path.startswith(prefix) for prefix in ALLOWED_PREFIXES)


class NoCache(SimpleHTTPRequestHandler):
    def do_GET(self):
        if not is_allowed_path(self.path):
            self.send_error(404, 'Not found')
            return
        super().do_GET()

    def do_HEAD(self):
        if not is_allowed_path(self.path):
            self.send_error(404, 'Not found')
            return
        super().do_HEAD()

    def list_directory(self, path):
        self.send_error(403, 'Directory listing is disabled')
        return None

    def end_headers(self):
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Referrer-Policy', 'no-referrer')
        if not self.path.startswith('/img/'):
            self.send_header('Cache-Control', 'no-store')
        super().end_headers()


ThreadingHTTPServer(('127.0.0.1', int(os.environ.get('PORT', '8124'))), partial(NoCache, directory=ROOT)).serve_forever()
