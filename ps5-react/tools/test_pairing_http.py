"""Focused native HTTP -> pairing deadline regression; no console or live relay."""
import http.server
import json
from pathlib import Path
import subprocess
import tempfile
import threading
from test_network import compile_client

REPO = Path(__file__).resolve().parents[2]
DATE = 'Tue, 01 Dec 2026 15:00:00 GMT'


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def date_time_string(self, timestamp=None):
        return DATE

    def do_GET(self):
        # Existing deployed relay: absolute expiry, no expiresInMs field.
        body = json.dumps({'code': 'ABCD1234', 'expires': 1796137500000,
                           'url': 'https://relay.invalid/connect#ABCD1234'}).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Set-Cookie', 'private-test-cookie')
        self.send_header('Authorization', 'private-test-auth')
        self.end_headers()
        self.wfile.write(body)


def main():
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with tempfile.TemporaryDirectory(prefix='overdrive-pair-http-') as temporary:
            binary = compile_client(Path(temporary))
            result = subprocess.run([str(binary), f'http://127.0.0.1:{server.server_port}/pair', '-'],
                                    capture_output=True, text=True, timeout=20, check=True)
            response = json.loads(result.stdout)
            assert response['status'] == 200 and response['state'] == 'completed', response
            assert response['headers']['date'] == DATE, response['headers']
            assert 'set-cookie' not in response['headers']
            assert 'authorization' not in response['headers']
            module = (REPO / 'remote/service/pairing.js').as_uri()
            script = f"""
import assert from 'node:assert/strict';
import {{localPairing}} from {json.dumps(module)};
let input='';for await(const chunk of process.stdin)input+=chunk;
const response=JSON.parse(input),reply=JSON.parse(response.body);
for(const skew of [600000,-600000,31536000000]){{
  const started=1796137200000+skew,received=started+250;
  const code=localPairing(reply,response.headers,started,received);
  assert.equal(code.expires-received,299750);
  assert.equal(code.url,reply.url);
}}
"""
            subprocess.run(['node', '--input-type=module', '-e', script],
                           input=result.stdout, text=True, check=True, timeout=10)
            print('PASS: native HTTP Date reaches pairing, clock skew preserves QR/code lifetime; private headers remain filtered')
    finally:
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    main()
