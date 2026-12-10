# NectarLink notices

The packaged NectarLink CLI is built separately with `python3 scripts/build_nectarlink.py`;
it is not downloaded or built when Amethyst launches. The build script stages the
executable under `resources/bin/` and writes the pinned source revision, archive
checksum, build command, and upstream notices alongside it.

NectarLink CLI is GPL-3.0-or-later with an upstream additional permission. Its core
library is MPL-2.0. Preserve the included license, additional permission, trademark
notice, and provenance when redistributing. NectarLink names and logos are not
licensed by the source-code licenses. This is a notice, not a legal review.
