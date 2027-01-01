"""Dev server for SPACE — serves the app/ folder, and the standard-library/ folder
beside it as /library/, with caching disabled so
edits show up on reload.

    python app/serve.py            # http://127.0.0.1:8123
    python app/serve.py 8200       # another port
    PORT=8200 python app/serve.py  # (or via the PORT env var)

The port is bound exclusively: if it's already in use the server exits with
a message instead of silently sharing the port (SO_REUSEADDR on Windows lets
a second process bind the same port, so requests could hit either one).

Standard library editing (local only). The app's Library → Edit and
"Save to standard library" write asset files through two endpoints:

    GET  /__library/status   -> {"writable": true, "dir": "..."}
    POST /__library/asset    body: one asset (kind "space-asset") or workstation kit ("space-kit")
         -> writes standard-library/assets/<category>/<id>.json, then rebuilds
            standard-library/assets/index.json (node tools/build_asset_index.mjs)
         -> 409 unless its "rev" is later than the file's on disk

Writes are refused unless the request comes from this server's own page
(Origin check + a custom header, so another website can't post to it), the
asset passes validation, and the path stays inside the assets folder.
SPACE_ASSET_WRITE_DIR points the writes at another folder (the smoke test
uses a copy, so it never touches the real library)."""
import http.server as H, socketserver as SC, os, sys, json, re, subprocess

ROOT = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(ROOT)
LIBRARY = os.path.join(REPO, "standard-library")
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", "8123"))
ASSET_DIR = os.path.abspath(os.environ.get("SPACE_ASSET_WRITE_DIR") or os.path.join(LIBRARY, "assets"))
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,79}$")
PPE = {"eye", "hearing", "gloves", "respirator", "faceshield", "closedtoe", "apron", "noLoose", "training"}
MAX_BODY = 512 * 1024
os.chdir(ROOT)


def check_kit(a, cats):
    """A workstation kit (mirrors tools/build_asset_index.mjs checkKit)."""
    p = []
    if not isinstance(a.get("id"), str) or not ID_RE.match(a["id"]): p.append('"id" must use lowercase letters, digits and -')
    if a.get("category") != "workstations" or "workstations" not in cats: p.append('"category" must be "workstations"')
    if not isinstance(a.get("label"), str) or not a["label"].strip(): p.append('"label" is required')
    if a.get("rev") is not None and (not isinstance(a["rev"], int) or isinstance(a["rev"], bool) or a["rev"] < 1): p.append('"rev" must be a whole number from 1')
    mem = a.get("members")
    if not isinstance(mem, list) or not mem:
        p.append('"members" must be a non-empty list')
        return p
    for i, m in enumerate(mem):
        w = "member %d" % (i + 1)
        if not isinstance(m, dict): p.append(w + ": not an object"); continue
        if not isinstance(m.get("ref"), dict) or not isinstance(m["ref"].get("id"), str): p.append(w + ": must be a standard item (ref.id)")
        if not isinstance(m.get("slot"), str) or not m["slot"]: p.append(w + ': "slot" is required')
        for k in ("w", "h"):
            v = m.get(k)
            if not isinstance(v, (int, float)) or isinstance(v, bool) or not v > 0: p.append(w + ': "%s" must be positive' % k)
    return p


def check_asset(a, cats):
    """Problems with an asset (empty list = fine). Mirrors tools/build_asset_index.mjs."""
    p = []
    if not isinstance(a, dict):
        return ["not a JSON object"]
    if a.get("kind") == "space-kit":
        return check_kit(a, cats)
    if a.get("kind") != "space-asset": p.append('"kind" must be "space-asset"')
    if not isinstance(a.get("id"), str) or not ID_RE.match(a["id"]): p.append('"id" must use lowercase letters, digits and -')
    if not isinstance(a.get("category"), str) or a["category"] not in cats or a["category"] == "workstations": p.append('"category" must be one of: ' + ", ".join(sorted(c for c in cats if c != "workstations")))
    if not isinstance(a.get("label"), str) or not a["label"].strip(): p.append('"label" is required')
    if a.get("elementClass") not in ("tool", "amenity", "furniture"): p.append('"elementClass" must be "tool", "amenity" or "furniture"')
    if a.get("elementClass") == "furniture" and a.get("subtype") not in ("table", "shelf", "cart", "cabinet", "chair", "mat"): p.append('furniture "subtype" must be table, shelf, cart, cabinet, chair or mat')
    if a.get("rev") is not None and (not isinstance(a["rev"], int) or isinstance(a["rev"], bool) or a["rev"] < 1): p.append('"rev" must be a whole number from 1')
    for k in ("widthFt", "depthFt"):
        v = a.get(k)
        if not isinstance(v, (int, float)) or isinstance(v, bool) or not v > 0: p.append('"%s" must be a positive number' % k)
    if a.get("ppe") is not None and (not isinstance(a["ppe"], list) or any(x not in PPE for x in a["ppe"])): p.append('"ppe" has an unknown key')
    return p


class NoCache(H.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        self.send_header("Pragma", "no-cache")
        super().end_headers()

    def translate_path(self, path):
        # the app asks for library/...; the files live in standard-library/, beside app/
        p = super().translate_path(path)
        rel = os.path.relpath(p, ROOT)
        if rel.split(os.sep)[0].lower() == "library":
            return os.path.join(LIBRARY, *rel.split(os.sep)[1:]) + ("/" if p.endswith("/") else "")
        return p

    def log_message(self, *a):
        sys.stderr.write("%s - %s\n" % (self.address_string(), a[0] % a[1:]))

    def _json(self, code, obj):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _same_origin(self):
        port = self.server.server_address[1]
        allowed = {"http://127.0.0.1:%d" % port, "http://localhost:%d" % port}
        return self.headers.get("Origin") in allowed and self.headers.get("X-Space-Library") == "1"

    def do_GET(self):
        if self.path.split("?")[0] == "/__library/status":
            return self._json(200, {"writable": os.path.isdir(ASSET_DIR), "dir": os.path.relpath(ASSET_DIR, REPO)})
        return super().do_GET()

    def do_POST(self):
        if self.path.split("?")[0] != "/__library/asset":
            return self._json(404, {"error": "not found"})
        if not self._same_origin():
            return self._json(403, {"error": "only this app's own page can save to the library"})
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > MAX_BODY:
            return self._json(413, {"error": "asset file too large"})
        try:
            a = json.loads(self.rfile.read(n).decode("utf-8"))
            cats = {c["id"] for c in json.load(open(os.path.join(ASSET_DIR, "categories.json"), encoding="utf-8"))["categories"]}
        except Exception as e:
            return self._json(400, {"error": "couldn't read the asset: %s" % e})
        bad = check_asset(a, cats)
        if bad:
            return self._json(400, {"error": "; ".join(bad)})
        folder = os.path.abspath(os.path.join(ASSET_DIR, a["category"]))
        path = os.path.abspath(os.path.join(folder, a["id"] + ".json"))
        if os.path.commonpath([path, ASSET_DIR]) != ASSET_DIR:
            return self._json(400, {"error": "bad path"})
        # a save must be a later version than the file on disk, so two people
        # editing the same item can't silently overwrite each other
        for sub in os.listdir(ASSET_DIR):
            cur = os.path.join(ASSET_DIR, sub, a["id"] + ".json")
            if os.path.isfile(cur):
                try:
                    disk = json.load(open(cur, encoding="utf-8"))
                    on_disk = disk.get("rev") or 1
                except Exception:
                    continue
                if (disk.get("kind") or "space-asset") != a.get("kind"):
                    return self._json(400, {"error": "the id \"%s\" is already used by %s in %s/" % (a["id"], "a workstation" if disk.get("kind") == "space-kit" else "a library item", sub)})
                if (a.get("rev") or 1) <= on_disk:
                    return self._json(409, {"error": "version %d of this item was saved since this page loaded the library. Reload the page to get it, then make your change again" % on_disk, "rev": on_disk})
        os.makedirs(folder, exist_ok=True)
        # keep what this save replaces, so a file the index builder rejects can be put back
        backup = {}
        for sub in os.listdir(ASSET_DIR):
            old = os.path.join(ASSET_DIR, sub, a["id"] + ".json")
            if os.path.isfile(old):
                backup[old] = open(old, "rb").read()
        # the same id in another category folder moved: remove the old file
        for old in backup:
            if old != path:
                os.remove(old)
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(a, indent=2, ensure_ascii=False) + "\n")
        rel = a["category"] + "/" + a["id"] + ".json"
        index = {"ok": False, "message": ""}
        try:
            r = subprocess.run(["node", os.path.join(ROOT, "tools", "build_asset_index.mjs"), "--dir", ASSET_DIR],
                               cwd=ROOT, capture_output=True, text=True, timeout=60)
            index = {"ok": r.returncode == 0, "message": (r.stdout + r.stderr).strip()}
        except Exception as e:
            index = {"ok": False, "message": "index not rebuilt (%s); run npm run assets:index" % e}
        # the index builder is the full rule set: if it skipped this file, undo the save
        mine = [ln.strip() for ln in index["message"].splitlines() if ln.strip().startswith(rel + ":")]
        if mine:
            os.remove(path)
            for old, data in backup.items():
                with open(old, "wb") as f:
                    f.write(data)
            subprocess.run(["node", os.path.join(ROOT, "tools", "build_asset_index.mjs"), "--dir", ASSET_DIR], cwd=ROOT, capture_output=True, text=True, timeout=60)
            return self._json(400, {"error": mine[0][len(rel) + 1:].strip()})
        return self._json(200, {"ok": True, "path": os.path.relpath(path, REPO).replace(os.sep, "/"), "index": index})


class Server(SC.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = False          # never share a port with another server

    def server_bind(self):
        import socket
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):   # Windows: refuse an in-use port
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


try:
    httpd = Server(("127.0.0.1", PORT), NoCache)
except OSError as e:
    sys.stderr.write("Port %d is already in use (%s). Pass another port: python app/serve.py 8200\n" % (PORT, e))
    sys.exit(1)
with httpd:
    sys.stderr.write("SPACE serving %s on http://127.0.0.1:%d (library writes: %s)\n" % (ROOT, PORT, ASSET_DIR))
    httpd.serve_forever()
