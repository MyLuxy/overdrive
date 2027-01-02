"""Exercise the real package proxy with controlled HTTP origins; no PS5 build."""
from pathlib import Path
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os, re, shlex, subprocess, tempfile, threading
from urllib.parse import urlsplit

root = Path(__file__).resolve().parents[1]
size = 12 * 1024 * 1024
data = bytes(range(251)) * (size // 251 + 1)
requests = []
valid_cookie = 'session=private'

class Origin(BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def do_GET(self):
        requests.append((self.path, dict(self.headers)))
        if self.path == '/private' and self.headers.get('Cookie') != valid_cookie:
            self.send_error(403); return
        if self.path == '/redirect':
            self.send_response(302); self.send_header('Location', '/private'); self.end_headers(); return
        match = re.fullmatch(r'bytes=(\d+)-(\d+)', self.headers.get('Range', ''))
        if not match: self.send_error(400); return
        first, last = map(int, match.groups())
        body = data[first:last + 1]
        self.send_response(206)
        # A same-length wrong range used to be accepted by read-ahead and could
        # silently corrupt the package handed to the native downloader.
        offset = 1 if self.path == '/wrong-range' else 0
        self.send_header('Content-Range', f'bytes {first + offset}-{last + offset}/{size}')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        try: self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError): pass

origin = ThreadingHTTPServer(('127.0.0.1', 0), Origin)
threading.Thread(target=origin.serve_forever, daemon=True).start()
origin_url = f'http://127.0.0.1:{origin.server_port}'
with tempfile.TemporaryDirectory(prefix='pkg-proxy-test-') as folder:
    binary = Path(folder) / 'proxy-test'
    flags = shlex.split(subprocess.check_output(['pkg-config', '--cflags', '--libs', 'libcurl', 'openssl', 'libarchive'], text=True))
    subprocess.run([*shlex.split(os.environ.get('CXX', 'c++')), '-std=c++20', '-Wall', '-Wextra', '-Werror', '-pthread',
        '-I', str(root/'native/shared'), str(root/'tools/tests/pkg_proxy_test.cpp'),
        str(root/'native/shared/pkg_proxy.cpp'), str(root/'native/shared/archive_reader.cpp'),
        str(root/'native/shared/archive_http.cpp'), '-o', str(binary), *flags], check=True)
    served_size = 3 * 1024 * 1024 + 123
    served_data = bytes(range(256)) * (served_size // 256 + 1)
    served_data = served_data[:served_size]
    served_file = Path(folder) / 'local.pkg'
    served_file.write_bytes(served_data)
    process = subprocess.Popen([str(binary), str(served_file), folder, str(served_size)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        port = int(process.stdout.readline())
        local_url = process.stdout.readline().strip()
        base = f'http://127.0.0.1:{port}'
        control = base + '/control/test-secret-with-more-than-sixteen-bytes'
        def request(path, method='GET', body=None, headers=None):
            if path.startswith('http://'): path = urlsplit(path).path
            connection = http.client.HTTPConnection('127.0.0.1', port, timeout=30)
            connection.request(method, path, body=body, headers=headers or {})
            result = connection.getresponse(); content = result.read(); status = result.status
            connection.close(); return status, content
        def add(path, headers='', token='-'):
            body = f'{token}\n{size}\n{origin_url}{path}\ngame.pkg\n{headers}'
            status, content = request(control + ('/add2' if headers else '/add'), 'POST', body)
            assert status == 200, (status, content)
            return dict(line.split('=', 1) for line in content.decode().splitlines())
        served = add('/private', 'Cookie: session=private\n')
        # HEAD is synthetic: the origin does not implement it.
        assert request(served['local'], 'HEAD')[0] == 200
        for first, last in [(0, 4095), (4096, 65535), (4096, 65535), (size - 4096, size - 1)]:
            status, body = request(served['local'], headers={'Range': f'bytes={first}-{last}'})
            assert status == 206 and body == data[first:last + 1]
        stats = request(control + '/stats')[1].decode().splitlines()
        fields = next(line.split() for line in stats if line.startswith(served['token']))
        assert int(fields[2]) > int(fields[7]) == 65536 + 4096, fields
        assert any(headers.get('Cookie') == 'session=private' for _, headers in requests)
        for _, headers in requests:
            first,last=map(int,re.fullmatch(r'bytes=(\d+)-(\d+)',headers['Range']).groups())
            assert last-first+1<=65536,'metadata probes unexpectedly prefetched large origin ranges'
        status,body=request(served['local'],headers={'Range':'bytes=65536-196607'})
        assert status==206 and body==data[65536:196608]
        # Refreshed credentials replace cached fetchers on the same served URL.
        valid_cookie = 'session=renewed'
        renewed = add('/private', 'Cookie: session=renewed\n', served['token'])
        assert renewed['local'] == served['local']
        status, body = request(renewed['local'], headers={'Range': 'bytes=100000-100999'})
        assert status == 206 and body == data[100000:101000]
        # A wide range bypasses read-ahead and exercises pass-through validation.
        status, body = request(renewed['local'], headers={'Range': f'bytes=0-{size - 1}'})
        assert status == 206 and body == data[:size]
        broken = add('/wrong-range')
        status, body = request(broken['local'], headers={'Range': 'bytes=100-199'})
        assert status == 502 and body != data[100:200]
        # A link that expires half way: the console hears a bad gateway, the app reads the origin's answer.
        def refused(token):
            line = next(l for l in request(control + '/stats')[1].decode().splitlines() if l.startswith(token))
            return int(line.split()[8])
        assert request(control + '/notice', 'POST', renewed['token'] + '\nLink expired')[0] == 200
        assert refused(renewed['token']) == 0
        valid_cookie = 'session=other'
        assert request(renewed['local'], headers={'Range': f'bytes=0-{size - 1}'})[0] == 502
        assert refused(renewed['token']) == 403
        fresh = add('/private', 'Cookie: session=other\n', renewed['token'])
        assert fresh['local'] == renewed['local'] and refused(fresh['token']) == 0
        status, body = request(renewed['local'], headers={'Range': f'bytes=0-{size - 1}'})
        assert status == 206 and body == data[:size]
        # Custom credentials must never be automatically redirected elsewhere.
        redirected = add('/redirect', 'Cookie: session=private\n')
        status, _ = request(redirected['local'], headers={'Range': 'bytes=0-99'})
        assert status == 502
        # Reject framing/header injection before touching the origin.
        invalid = f'-\n{size}\n{origin_url}/private\ngame.pkg\nHost: evil\n'
        assert request(control + '/add2', 'POST', invalid)[0] >= 400
        def raw(path, method='GET', headers=None):
            connection = http.client.HTTPConnection('127.0.0.1', port, timeout=30)
            connection.request(method, urlsplit(path).path, headers=headers or {})
            result = connection.getresponse(); content = result.read()
            reply = (result.status, dict(result.getheaders()), content)
            connection.close(); return reply
        def served_stats():
            token = urlsplit(local_url).path.split('/')[1]
            line = next(l for l in request(control + '/stats')[1].decode().splitlines() if l.startswith(token))
            fields = line.split(); return int(fields[1]), int(fields[2]), int(fields[7])
        status, headers, body = raw(local_url, 'HEAD')
        assert status == 200 and headers['Content-Length'] == str(served_size) and body == b'', (status, headers)
        status, headers, body = raw(local_url, headers={'Range': 'bytes=0-4095'})
        assert status == 206 and body == served_data[:4096], status
        assert headers['Content-Range'] == f'bytes 0-4095/{served_size}'
        # A range across the 1 MiB read chunks of the file.
        first, last = 1048000, 2200000
        status, headers, body = raw(local_url, headers={'Range': f'bytes={first}-{last}'})
        assert status == 206 and body == served_data[first:last + 1]
        assert headers['Content-Range'] == f'bytes {first}-{last}/{served_size}'
        status, headers, body = raw(local_url, headers={'Range': f'bytes={served_size - 100}-'})
        assert status == 206 and body == served_data[-100:] and headers['Content-Range'] == f'bytes {served_size - 100}-{served_size - 1}/{served_size}'
        total, delivered, unique = served_stats()
        assert total == served_size and delivered == 4096 + (last - first + 1) + 100, (total, delivered, unique)
        assert unique == 4096 + (last - first + 1) + 100
        status, headers, body = raw(local_url, headers={'Range': f'bytes={served_size + 10}-{served_size + 20}'})
        assert status == 416 and headers['Content-Range'] == f'bytes */{served_size}', status
        status, headers, body = raw(local_url)
        assert status == 200 and headers['Content-Length'] == str(served_size) and body == served_data
        total, delivered, unique = served_stats()
        assert unique == served_size and delivered == served_size + 4096 + (last - first + 1) + 100, (delivered, unique)
        wrong = local_url.replace(urlsplit(local_url).path.split('/')[1], '0' * 64)
        assert raw(wrong, 'HEAD')[0] == 404 and raw(wrong)[0] == 404
    finally:
        process.communicate('\n', timeout=15)
        assert process.returncode == 0
        origin.shutdown()
print('PASS: served local file, range identity, cookie forwarding, synthetic HEAD, shared cache, unique coverage, redirect and header guards')
