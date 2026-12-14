#!/usr/bin/env python3
# Test double of restic for deploy/tests/backup.test.sh (run through backup-fakes/restic): a repository is a plain folder of
# snapshots; s3: repositories map to folders under FAKE_S3_ROOT. Every call is logged (argv
# and whether the credentials came through the environment).
import datetime, json, os, shutil, sys

args = sys.argv[1:]
log = os.environ.get("FAKE_LOG")
repo = os.environ.get("RESTIC_REPOSITORY", "")
if log:
    with open(log, "a") as f:
        creds = "with-aws-env" if os.environ.get("AWS_SECRET_ACCESS_KEY") else "no-aws-env"
        pw = "with-password-file" if os.path.isfile(os.environ.get("RESTIC_PASSWORD_FILE", "")) else "no-password"
        f.write(f"restic[{repo}] {creds} {pw} " + " ".join(args) + "\n")

if args and args[0] == "version":
    print("restic 0.19.0 compiled with go1.24 on linux/amd64")
    sys.exit(0)
if repo.startswith("s3:"):
    if os.environ.get("FAKE_REMOTE_FAIL") == "1":
        print("Fatal: unable to open repository: connection refused", file=sys.stderr)
        sys.exit(1)
    repo = os.path.join(os.environ["FAKE_S3_ROOT"], repo.replace("/", "_").replace(":", "_"))
if not os.path.isfile(os.environ.get("RESTIC_PASSWORD_FILE", "")):
    print("Fatal: no password", file=sys.stderr)
    sys.exit(1)

def opt(name, default=None):
    return args[args.index(name) + 1] if name in args else default

def snapshots():
    root = os.path.join(repo, "snapshots")
    out = []
    for name in sorted(os.listdir(root)) if os.path.isdir(root) else []:
        out.append(json.load(open(os.path.join(root, name, "meta.json"))))
    return out

cmd = args[0] if args else ""
if cmd == "init":
    os.makedirs(repo, exist_ok=True)
    open(os.path.join(repo, "config"), "w").write("fake")
elif cmd == "cat":
    sys.exit(0 if os.path.isfile(os.path.join(repo, "config")) else 1)
elif cmd == "backup":
    if not os.path.isfile(os.path.join(repo, "config")):
        sys.exit(1)
    tags = [args[i + 1] for i, a in enumerate(args) if a == "--tag"]
    n = len(snapshots())
    sid = f"{n:08x}" + "a" * 56
    dest = os.path.join(repo, "snapshots", f"{n:04d}")
    shutil.copytree(".", os.path.join(dest, "data"))
    meta = {"id": sid, "short_id": sid[:8], "time": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "hostname": opt("--host"), "tags": tags, "paths": [os.getcwd()], "dir": dest}
    json.dump(meta, open(os.path.join(dest, "meta.json"), "w"))
elif cmd == "snapshots":
    print(json.dumps(snapshots()))
elif cmd == "restore":
    wanted = set(opt("--tag", "").split(","))
    match = [s for s in snapshots() if wanted <= set(s["tags"])]
    if not match:
        sys.exit(1)
    shutil.copytree(os.path.join(match[-1]["dir"], "data"), opt("--target"), dirs_exist_ok=True)
elif cmd in ("forget", "prune", "check"):
    sys.exit(0)
else:
    sys.exit(0)
