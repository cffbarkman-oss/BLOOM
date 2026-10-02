"""Structural checks only: no visual approval, product methodology, or app test claims."""
from pathlib import Path
from html.parser import HTMLParser
import hashlib, struct
root=Path(__file__).resolve().parents[1]
reviews={"TAB5_VISUAL_REVIEW.md":"599dad714432514c29d08f9b08649e1ef228ef79dcedb32cb91ae7a5fd1c5e7b","TAB6_INTERFACE_REVIEW.md":"ea71a9887510f7103d35ac01d738294153a019f04b52d2dfe388ad2b9411cbd0"}
for name,digest in reviews.items():
 assert hashlib.sha256((root/"docs/reviews"/name).read_bytes()).hexdigest()==digest, "Historical review changed: "+name
for name in ["AGENTS.md","CLAUDE.md","docs/FOUNDATION.md","docs/DECISIONS.md","docs/MIGRATION_HANDOFF.md","docs/TOKEN_PAGE_SPEC.md"]:
 assert (root/name).is_file() and (root/name).read_text().strip(), "Missing document: "+name
names=["desktop-mockup","mobile-mockup","sparse-coverage-example","stale-conflicting-example","assistant-panel-desktop","assistant-panel-mobile","assistant-locked"]
for name in names:
 p=root/"docs/visual-review"/name
 text=p.with_suffix(".html").read_text()
 HTMLParser().feed(text)
 assert "<html" in text.lower() and "</html>" in text.lower(), "Incomplete HTML: "+name
 data=p.with_suffix(".png").read_bytes()
 assert data[:8]==b"\x89PNG\r\n\x1a\n" and data[12:16]==b"IHDR", "Invalid PNG: "+name
 width,height=struct.unpack(">II",data[16:24])
 assert 0<width<=20000 and 0<height<=20000, "Invalid dimensions: "+name
print("Preserved documents, historical review hashes and seven HTML/PNG pairs verified.")
print("Visual correctness, accessibility, interaction and product decisions require separate review.")
