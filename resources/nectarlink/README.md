# NectarLink notices

The packaged NectarLink CLI is built separately with `python3 scripts/build_nectarlink.py`
(use `python` where `python3` is unavailable, such as many Windows installations); it is
not downloaded or built when Amethyst launches. The executable and `nectarlink-notices/`
folder are staged under `resources/bin/`, which is included by electron-builder. The
notices folder contains the exact source archive used for the build as well as the pinned
revision, archive checksum, build command, and upstream license materials.

NectarLink CLI is GPL-3.0-or-later with an upstream additional permission. Its core
library is MPL-2.0. Preserve the included source archive, license, additional permission,
trademark notice, and provenance when redistributing. NectarLink names and logos are not
licensed by the source-code licenses. This is a notice, not a legal review.
