#!/usr/bin/env python3
"""Backfill WebP cover/hero variants in R2 for the pre-variant catalogue.

PageSpeed 23 Dec 2026: home shipped ~73 MB of original covers (7 MB .bmp
twice, multi-MB png/jpg). New uploads write variants at ingest; this script
creates `<key>.w400.webp` / `.w800.webp` (hero: `.w800/.w1600`) beside every
existing image original. Originals are never modified or deleted. The app
signer falls back to the original until a variant exists, so this can run
any time, repeatedly (existing variants are skipped).

Usage (credentials from env only, never printed):
  R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... \
    python3 scripts/backfill-cover-variants.py [--dry-run] [--limit N]

Requires: Pillow (pip install Pillow). Endpoint/bucket match src/lib/r2.server.ts.
"""
import argparse, hashlib, hmac, io, os, sys, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

ENDPOINT = "https://231415d20c628abc20c285627e045eb0.r2.cloudflarestorage.com"
BUCKET = "wesu"
PREFIXES = ["album-art/", "artist-images/", "user-avatars/", "label-images/", "hero-images/"]
IMG_EXT = (".jpg", ".jpeg", ".png", ".bmp", ".webp", ".tiff", ".avif")
MIN_BYTES = 60 * 1024  # small originals already fine; still variant bmp/png below via ext rule


def sign(method, url, body=b"", headers=None):
    ak, sk = os.environ["R2_ACCESS_KEY_ID"], os.environ["R2_SECRET_ACCESS_KEY"]
    now = datetime.now(timezone.utc)
    amzdate, datestamp = now.strftime("%Y%m%dT%H%M%SZ"), now.strftime("%Y%m%d")
    u = urllib.parse.urlparse(url)
    payload_hash = hashlib.sha256(body).hexdigest()
    hdrs = {"host": u.netloc, "x-amz-content-sha256": payload_hash, "x-amz-date": amzdate}
    if headers:
        hdrs.update({k.lower(): v for k, v in headers.items()})
    signed = ";".join(sorted(hdrs))
    canon = "\n".join([method, u.path, u.query,
                       "".join(f"{k}:{hdrs[k].strip()}\n" for k in sorted(hdrs)),
                       signed, payload_hash])
    scope = f"{datestamp}/auto/s3/aws4_request"
    to_sign = "\n".join(["AWS4-HMAC-SHA256", amzdate, scope,
                         hashlib.sha256(canon.encode()).hexdigest()])
    def H(key, msg): return hmac.new(key, msg.encode(), hashlib.sha256).digest()
    key = H(H(H(H(("AWS4" + sk).encode(), datestamp), "auto"), "s3"), "aws4_request")
    sig = hmac.new(key, to_sign.encode(), hashlib.sha256).hexdigest()
    hdrs["authorization"] = (f"AWS4-HMAC-SHA256 Credential={ak}/{scope}, "
                             f"SignedHeaders={signed}, Signature={sig}")
    return hdrs


def req(method, url, body=b"", headers=None):
    r = urllib.request.Request(url, data=body if method != "GET" else None,
                               method=method, headers=sign(method, url, body, headers))
    with urllib.request.urlopen(r, timeout=60) as resp:
        return resp.status, resp.read()


def list_keys(prefix):
    keys, token = [], None
    while True:
        q = {"list-type": "2", "prefix": prefix, "max-keys": "1000"}
        if token: q["continuation-token"] = token
        url = f"{ENDPOINT}/{BUCKET}?" + urllib.parse.urlencode(q)
        _, body = req("GET", url)
        root = ET.fromstring(body)
        ns = {"s": "http://s3.amazonaws.com/doc/2006-03-01/"}
        for c in root.findall("s:Contents", ns):
            keys.append((c.findtext("s:Key", "", ns), int(c.findtext("s:Size", "0", ns))))
        token = root.findtext("s:NextContinuationToken", None, ns)
        if not token: return keys


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--fix-metadata", action="store_true",
                    help="also rewrite originals' Cache-Control metadata (copy onto itself); "
                         "R2 may ignore response-cache-control on presigned GETs")
    args = ap.parse_args()
    if not os.environ.get("R2_ACCESS_KEY_ID") or not os.environ.get("R2_SECRET_ACCESS_KEY"):
        sys.exit("Set R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY (Vercel env values) first.")
    from PIL import Image

    done = skipped = failed = 0
    for prefix in PREFIXES:
        widths = [800, 1600] if prefix == "hero-images/" else [400, 800]
        all_keys = list_keys(prefix)
        existing = {k for k, _ in all_keys}
        for key, size in all_keys:
            low = key.lower()
            if not low.endswith(IMG_EXT) or ".w400.webp" in low or ".w800.webp" in low or ".w1600.webp" in low:
                continue
            if size < MIN_BYTES and not low.endswith((".bmp", ".png")):
                continue
            todo = [w for w in widths if f"{key}.w{w}.webp" not in existing]
            if not todo:
                skipped += 1; continue
            if args.limit and done >= args.limit:
                print(f"limit reached: done={done} skipped={skipped} failed={failed}"); return
            print(f"{'[dry] ' if args.dry_run else ''}{key} {size//1024}KiB -> {todo}")
            if args.dry_run:
                done += 1; continue
            try:
                _, data = req("GET", f"{ENDPOINT}/{BUCKET}/" + urllib.parse.quote(key))
                img = Image.open(io.BytesIO(data)); img.load()
                if img.mode not in ("RGB", "RGBA"):
                    img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
                for w in todo:
                    out = img.copy(); out.thumbnail((w, w), Image.LANCZOS)
                    buf = io.BytesIO(); out.save(buf, "WEBP", quality=80, method=4)
                    body = buf.getvalue()
                    req("PUT", f"{ENDPOINT}/{BUCKET}/" + urllib.parse.quote(f"{key}.w{w}.webp"),
                        body, {"content-type": "image/webp",
                               "cache-control": "public, max-age=31536000, immutable"})
                    print(f"  w{w}: {len(body)//1024}KiB")
                if args.fix_metadata:
                    # HEAD for content-type, then CopyObject REPLACE metadata.
                    url = f"{ENDPOINT}/{BUCKET}/" + urllib.parse.quote(key)
                    r = urllib.request.Request(url, method="HEAD", headers=sign("HEAD", url))
                    with urllib.request.urlopen(r, timeout=30) as resp:
                        ctype = resp.headers.get("content-type") or "application/octet-stream"
                    req("PUT", url, b"", {
                        "x-amz-copy-source": f"/{BUCKET}/" + urllib.parse.quote(key),
                        "x-amz-metadata-directive": "REPLACE",
                        "content-type": ctype,
                        "cache-control": "public, max-age=31536000, immutable"})
                    print("  metadata cache-control rewritten")
                done += 1
            except Exception as e:  # keep going; originals untouched
                failed += 1; print(f"  FAILED {key}: {e}")
    print(f"done={done} skipped={skipped} failed={failed}")


if __name__ == "__main__":
    main()
