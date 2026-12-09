# SPDX-License-Identifier: GPL-3.0-or-later
"""Build libtransmission for the title, not the upstream daemon or manager."""
import hashlib
import json
import os
import shutil
import tarfile

from common import DEPS, LOCK, ROOT, digest, fetch, run

TARGETS = ("deflate", "dht", "event", "miniupnpc", "natpmp", "psl",
           "MadlerCrcany", "libb64", "libutp", "wildmat")
ARCHIVES = ("libtransmission.a", "libMadlerCrcany.a", "libwildmat.a", "libb64.a", "libutp.a")
EXTERNAL = ("libdeflate.a", "libdht.a", "libevent.a", "libevent_pthreads.a",
            "libminiupnpc.a", "libnatpmp.a", "libpsl.a")


def build(sdk, ports, env):
    lock = LOCK["transmission"]
    version = lock["version"]
    patches = [ROOT / name for name in lock["patches"]]
    identity = [lock["sha256"], digest(sdk / "toolchain/prospero.cmake"),
                digest(ports / "lib/libcurl.a"), *map(digest, patches)]
    key = hashlib.sha256(":".join(identity).encode()).hexdigest()[:16]
    base = DEPS / f"transmission-{version}-{key}"
    base.mkdir(parents=True, exist_ok=True)
    archive = fetch(lock["url"], DEPS / f"transmission-{version}.tar.xz", lock["sha256"])
    src, target = base / f"transmission-{version}", base / "ps5"
    ready = base / "patched"
    if not ready.is_file():
        with tarfile.open(archive) as package:
            package.extractall(base, filter="data")
        for patch in patches:
            run(["patch", "--batch", "-p1", "-i", patch], cwd=src, log=base / f"{patch.stem}.log")
        ready.write_text(key + "\n")

    lib, include = ports / "lib", ports / "include"
    disabled = ("ENABLE_DAEMON", "ENABLE_GTK", "ENABLE_QT", "ENABLE_MAC", "RUN_CLANG_TIDY",
                "ENABLE_UTILS", "ENABLE_CLI", "ENABLE_TESTS", "ENABLE_NLS", "INSTALL_DOC",
                "INSTALL_WEB", "REBUILD_WEB", "WITH_INOTIFY", "WITH_KQUEUE", "WITH_SYSTEMD",
                "USE_SYSTEM_EVENT2", "USE_SYSTEM_DEFLATE", "USE_SYSTEM_DHT", "USE_SYSTEM_MINIUPNPC",
                "USE_SYSTEM_NATPMP", "USE_SYSTEM_UTP", "USE_SYSTEM_B64", "USE_SYSTEM_PSL")
    env = {**env, "CMAKE_POLICY_VERSION_MINIMUM": "3.5"}
    run(["cmake", "-S", src, "-B", target, "-G", "Unix Makefiles", "-DCMAKE_BUILD_TYPE=Release",
         f"-DCMAKE_TOOLCHAIN_FILE={sdk / 'toolchain/prospero.cmake'}",
         f"-DOPENSSL_ROOT_DIR={ports}", f"-DOPENSSL_INCLUDE_DIR={include}", "-DOPENSSL_USE_STATIC_LIBS=ON",
         f"-DOPENSSL_SSL_LIBRARY={lib / 'libssl.a'}", f"-DOPENSSL_CRYPTO_LIBRARY={lib / 'libcrypto.a'}",
         f"-DCURL_INCLUDE_DIR={include}", f"-DCURL_LIBRARY={lib / 'libcurl.a'}",
         f"-DCMAKE_CXX_STANDARD_LIBRARIES={lib / 'libz.a'}", "-DENABLE_UTP=ON",
         *[f"-D{name}=OFF" for name in disabled]], env=env, log=base / "configure.log")
    jobs = str(min(os.cpu_count() or 1, 4))
    run(["cmake", "--build", target, "-j", jobs, "--target", *TARGETS],
        env=env, log=base / "dependencies.log")
    run(["cmake", "--build", target, "-j", jobs, "--target", "transmission"],
        env=env, log=base / "build.log")
    libraries = []
    for name in (*ARCHIVES, *EXTERNAL):
        matches = [p for p in target.rglob(name) if name in ARCHIVES or "pfx" in p.parts]
        if len(matches) != 1:
            raise RuntimeError(f"Expected one static Transmission archive {name}, found {matches}")
        libraries.extend(matches)
    return src, libraries


def copy_notices(src, out):
    out.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src / "COPYING", out / "COPYING")
    shutil.copy2(src / "AUTHORS", out / "AUTHORS")
    shutil.copytree(src / "licenses", out / "licenses", dirs_exist_ok=True)
    for path in (src / "third-party").rglob("*"):
        if path.is_file() and path.name.upper().startswith(("LICENSE", "COPYING", "COPYRIGHT", "NOTICE")):
            dest = out / path.relative_to(src)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, dest)
    (out / "SOURCE.json").write_text(json.dumps(LOCK["transmission"], indent=2) + "\n")
