"""Private resource probes must use the same credentials as actual file reads."""
from pathlib import Path
import os,shlex,subprocess,tempfile
root=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='service-resource-') as folder:
    binary=Path(folder)/'service-resource-test'
    subprocess.run([*shlex.split(os.environ.get('CXX','c++')),'-std=c++20','-Wall','-Wextra','-Werror',
        '-I',str(root/'native/service'),str(root/'tools/tests/service_resource_io_test.cpp'),'-o',str(binary)],check=True)
    subprocess.run([str(binary)],check=True,timeout=10)
print('PASS: private resource reads, real/effective credential mismatch, cached identity, empty and missing files')
