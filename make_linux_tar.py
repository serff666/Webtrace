import os, shutil, tarfile
from pathlib import Path

root = Path("release/linux-unpacked")
stage_root = Path("release/linux-package")
pkg = stage_root / "WebTrace-1.0.0-linux-x64"
if stage_root.exists():
    shutil.rmtree(stage_root)
pkg.mkdir(parents=True)

# copy app
for item in root.iterdir():
    dest = pkg / item.name
    if item.is_dir():
        shutil.copytree(item, dest)
    else:
        shutil.copy2(item, dest)

# docs + icon + scripts, LF endings and executable bit
for name in ("start.sh", "install-desktop.sh"):
    data = Path("packaging/linux", name).read_bytes().replace(b"\r\n", b"\n")
    (pkg / name).write_bytes(data)
    os.chmod(pkg / name, 0o755)
shutil.copy2("build/icon.png", pkg / "webtrace.png")
(data := Path("packaging/linux/README-Linux.txt").read_bytes().replace(b"\r\n", b"\n"))
(pkg / "README-Linux.txt").write_bytes(data)

# executable bits on Windows (informational; tar mode set below)
for name in ("webtrace", "chrome-sandbox", "chrome_crashpad_handler"):
    try:
        os.chmod(pkg / name, 0o755)
    except Exception:
        pass

out = Path("release/WebTrace-1.0.0-linux-x64.tar.gz")
execs = {"webtrace", "chrome-sandbox", "chrome_crashpad_handler", "start.sh", "install-desktop.sh"}
dirs = {""}
for dirpath, dirnames, filenames in os.walk(pkg):
    rel = os.path.relpath(dirpath, pkg)
    if rel == ".":
        rel = ""
    dirs.add(rel)
    for d in dirnames:
        dirs.add(os.path.join(rel, d) if rel else d)

with tarfile.open(out, "w:gz", compresslevel=6) as tar:
    def add(path: Path, arcname: str):
        info = tar.gettarinfo(str(path), arcname)
        rel = os.path.relpath(path, pkg)
        base = os.path.basename(rel)
        if path.is_dir():
            info.mode = 0o755
        elif base in execs:
            info.mode = 0o755
        else:
            info.mode = 0o644
        info.uid = info.gid = 0
        info.uname = info.gname = "root"
        if path.is_file():
            with path.open("rb") as fh:
                tar.addfile(info, fh)
        else:
            tar.addfile(info)
    add(pkg, "WebTrace-1.0.0-linux-x64")
    for dirpath, dirnames, filenames in os.walk(pkg):
        dirnames.sort(); filenames.sort()
        base_rel = os.path.relpath(dirpath, pkg)
        for d in dirnames:
            p = Path(dirpath) / d
            arc = "WebTrace-1.0.0-linux-x64/" + (os.path.join(base_rel, d) if base_rel != "." else d)
            add(p, arc)
        for f in filenames:
            p = Path(dirpath) / f
            arc = "WebTrace-1.0.0-linux-x64/" + (os.path.join(base_rel, f) if base_rel != "." else f)
            add(p, arc)

print("tar", out, out.stat().st_size)
