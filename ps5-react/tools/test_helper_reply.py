"""Exercise SDK diagnostic output before a payload's ready/fail handshake."""
from pathlib import Path
import os,shlex,subprocess,tempfile
root=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='helper-reply-') as folder:
    binary=Path(folder)/'helper-reply-test'
    subprocess.run([*shlex.split(os.environ.get('CXX','c++')),'-std=c++20','-Wall','-Wextra','-Werror',
        '-I',str(root/'native/shared'),str(root/'tools/tests/helper_reply_test.cpp'),'-o',str(binary)],check=True)
    subprocess.run([str(binary)],check=True,timeout=10)
print('PASS: SDK diagnostics, service readiness, helper ports, explicit failures and bounded reads')
