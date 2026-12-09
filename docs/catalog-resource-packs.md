# Catalog packaging (1.1.6)

The original JSON files in `app/data/releases` and `app/data/pages` remain the
source of truth. The `jsonResourcePacks` manifest option groups their original
UTF-8 text into deterministic JSON objects of at most 256 KiB, with a path index.
This changes packaging only: URLs, passwords, source selection and game metadata
remain byte-for-byte identical. This is packing, not filesystem compression.

Both the app image and the background service embed the same generated resources.
The catalog reader keeps one pack and the index, rather than loading the entire
catalog. Existing release and page caches retain their limits. Catalog updates
take precedence, including additions and removals. Unpacked desktop previews
continue to read individual files when no pack index exists.

EXFAT images default to 64 KiB allocation units. Packing avoids allocating a
separate cluster for each small JSON. The existing 32 MiB slack is retained.
This restores the recommended allocation unit but does not establish that the
previous 8 KiB unit caused kernel panics; console testing is still required.

Verification covers exact JSON text, bounded deterministic packs, cache eviction,
catalog update precedence and invalid inputs. Private build verification checks
every packaged JSON against the source snapshot and checks app/service parity.
