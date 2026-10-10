"""Read-only, loopback-only static preview. Serves new views and their two dependencies."""
import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

HERE = Path(__file__).resolve().parent
BASE = HERE.parent

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE), **kwargs)

    def allowed(self):
        path = unquote(urlsplit(self.path).path)
        if path in ('/', '/views', '/views/'):
            self.path = '/views/index.html'
            return True
        target = (BASE / path.lstrip('/')).resolve()
        if not target.is_relative_to(BASE) or any(part.startswith('.') for part in Path(path).parts):
            return False
        if target.is_relative_to(HERE):
            return target.is_file() and target.suffix in ('.html', '.js', '.css', '.json')
        return target in {BASE / 'facts/demo-facts.json', BASE / 'fonts/Geist-var.woff2', BASE / 'fonts/GeistMono-var.woff2'}

    def do_GET(self):
        if not self.allowed():
            self.send_error(404)
            return
        super().do_GET()

    def do_HEAD(self):
        if not self.allowed():
            self.send_error(404)
            return
        super().do_HEAD()

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def list_directory(self, path):
        self.send_error(404)
        return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8766)
    args = parser.parse_args()
    server = ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
    print(f'Views: http://localhost:{args.port}/views/', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()

if __name__ == '__main__':
    main()