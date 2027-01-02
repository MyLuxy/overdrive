#!/usr/bin/env python3
"""Exercise archive registration and ranged PKG delivery through the native proxy."""
from pathlib import Path
import binascii
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
import shlex
import struct
import subprocess
import tempfile
import threading
from urllib.parse import urlsplit

root = Path(__file__).resolve().parents[1]


def vint(value):
    encoded = bytearray()
    while value >= 0x80:
        encoded.append((value & 0x7f) | 0x80)
        value >>= 7
    encoded.append(value)
    return bytes(encoded)


def rar5_block(header, data=b""):
    size = vint(len(header))
    return struct.pack("<I", binascii.crc32(size + header)) + size + header + data


def rar5_file(name, data):
    encoded = name.encode()
    fields = (vint(4) + vint(len(data)) + vint(0o100644)
              + struct.pack("<I", binascii.crc32(data))
              + vint(0) + vint(1) + vint(len(encoded)) + encoded)
    return rar5_block(vint(2) + vint(2) + vint(len(data)) + fields, data)


def rar5(files):
    return (b"Rar!\x1a\x07\x01\x00" + rar5_block(bytes([1, 0, 0])
            ) + b"".join(rar5_file(name, data) for name, data in files)
            + rar5_block(bytes([5, 0, 0])))


def pkg_bytes(size, magic=b"\x7fCNT", content_id=b"UP0000-CUSA00000_00-ABCDEFGHIJKLMNOP"):
    content = bytearray((i * 13 + 128) & 0xff for i in range(size))
    content[:4] = magic
    content[0x40:0x40 + 36] = content_id
    return bytes(content)


class QuietServer(ThreadingHTTPServer):
    daemon_threads = True


class QuietHandler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass


with tempfile.TemporaryDirectory(prefix="pkg-proxy-archive-test-") as folder:
    directory = Path(folder)
    package = pkg_bytes(196723)
    # Keep v116 regression bytes >= 0x80 in the fixture; bytes compares unsigned values.
    assert any(byte >= 0x80 for byte in package)
    archive_path = directory / "game.rar"
    archive_path.write_bytes(rar5([
        ("readme.txt", b"not a package"),
        ("game/Content/Package.pkg", package),
    ]))
    bad_archive = directory / "invalid.rar"
    bad_archive.write_bytes(b"not an archive")
    invalid_header_path = directory / "bad-header.rar"
    invalid_header_path.write_bytes(rar5([("bad.pkg", b"\x00" * 256)]))
    invalid_id_path = directory / "bad-id.rar"
    invalid_id_path.write_bytes(rar5([("bad-id.pkg", pkg_bytes(256, content_id=b"x" * 36))]))
    short_header_path = directory / "short-header.rar"
    short_header_path.write_bytes(rar5([("short.pkg", b"\x7fCNT")]))
    ps5_package = pkg_bytes(2048, magic=b"\x7fFIH")
    ps5_archive = directory / "ps5.rar"
    ps5_archive.write_bytes(rar5([("ps5.pkg", ps5_package)]))

    binary = directory / "proxy-test"
    flags = shlex.split(subprocess.check_output(
        ["pkg-config", "--cflags", "--libs", "libcurl", "openssl", "libarchive"],
        text=True,
    ))
    subprocess.run([
        *shlex.split(os.environ.get("CXX", "c++")), "-std=c++20", "-Wall",
        "-Wextra", "-Werror", "-pthread", "-I", str(root / "native/shared"),
        str(root / "tools/tests/pkg_proxy_test.cpp"),
        str(root / "native/shared/pkg_proxy.cpp"),
        str(root / "native/shared/archive_reader.cpp"),
        str(root / "native/shared/archive_http.cpp"),
        "-o", str(binary), *flags,
    ], check=True)
    process = subprocess.Popen(
        [str(binary)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
    )
    try:
        port = int(process.stdout.readline())
        base = f"http://127.0.0.1:{port}"
        control = base + "/control/test-secret-with-more-than-sixteen-bytes"

        def request(path, method="GET", body=None, headers=None):
            if path.startswith("http://"):
                path = urlsplit(path).path
            connection = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
            connection.request(method, path, body=body, headers=headers or {})
            response = connection.getresponse()
            result = response.status, dict(response.getheaders()), response.read()
            connection.close()
            return result

        def register(path, entry, total):
            payload = f"-\n{total}\n{path}\n{entry}\ngame.pkg\n"
            return request(control + "/addarchive", "POST", payload)

        status, ping_headers, ping_body = request(control + "/ping")
        assert status == 200 and b"archive-v1" in ping_body
        status, headers, body = register(
            str(archive_path), "game/Content/Package.pkg", len(package),
        )
        assert status == 200, (status, body)
        served = dict(line.split("=", 1) for line in body.decode().splitlines())
        url = served["local"]

        status, headers, body = request(url, "HEAD")
        assert status == 200 and headers["Content-Length"] == str(len(package)) and not body
        status, headers, body = request(
            url, "HEAD", headers={"Range": "bytes=17-107"},
        )
        assert status == 206 and headers["Content-Range"] == f"bytes 17-107/{len(package)}" and not body
        status, headers, body = request(url)
        assert status == 200 and body == package
        status, headers, body = request(
            url, headers={"Range": "bytes=65530-131111"},
        )
        assert status == 206
        assert headers["Content-Range"] == f"bytes 65530-131111/{len(package)}"
        assert headers["Content-Length"] == str(131111 - 65530 + 1)
        assert body == package[65530:131112]
        status, headers, body = request(
            url, headers={"Range": f"bytes={len(package) - 1024}-"},
        )
        assert status == 206 and body == package[-1024:]
        status, headers, _ = request(
            url, headers={"Range": f"bytes={len(package)}-{len(package) + 10}"},
        )
        assert status == 416 and headers["Content-Range"] == f"bytes */{len(package)}"
        status, _, body = register(str(ps5_archive), "ps5.pkg", len(ps5_package))
        assert status == 200, body

        stats = request(control + "/stats")[2].decode().splitlines()
        fields = next(line.split() for line in stats if line.startswith(served["token"]))
        assert int(fields[2]) == len(package) + (131111 - 65530 + 1) + 1024
        assert int(fields[7]) == len(package)

        invalid = [
            (str(bad_archive), "bad.pkg", 100),
            (str(invalid_header_path), "bad.pkg", 256),
            (str(invalid_id_path), "bad-id.pkg", 256),
            (str(short_header_path), "short.pkg", 4),
            (str(archive_path), "game/Content/Package.pkg", len(package) + 1),
            (str(archive_path), "missing.pkg", len(package)),
            (str(archive_path), "../Package.pkg", len(package)),
            (str(directory / "../game.rar"), "game/Content/Package.pkg", len(package)),
        ]
        for path, entry, total in invalid:
            status, _, body = register(path, entry, total)
            assert status >= 400, (path, entry, status, body)
        assert request(url)[2] == package
    finally:
        process.communicate("\n", timeout=15)
        assert process.returncode == 0

print("PASS: archive registration, selected PKG validation, GET/HEAD, 206 ranges, byte identity and failure cases")
