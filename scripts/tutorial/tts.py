#!/usr/bin/env python3
"""
Voice-over for the Rokar POS tutorial videos.

One mp3 per step per language (Microsoft Edge neural voices through edge-tts),
then a timing plan that the compose script uses to RE-TIME the video so that no
word of speech is ever cut: a step whose narration is longer than its screen
time gets a longer segment (the video freezes on its last frame for the extra
seconds), and the next step simply starts later.

The Roman Urdu version and the English version are timed independently, because
the two voice-over lengths are different.

Caching: every mp3 is named after a hash of its text, so a re-run only
re-synthesises the steps whose narration actually changed.

Usage:
    python scripts/tutorial/tts.py            # every chapter
    python scripts/tutorial/tts.py --chapter 07
    python scripts/tutorial/tts.py --report   # only print the fit report

Output (outside the repository):
    E:\\temp\\tutorial\\out\\voice\\<chapter>\\<NN>.<lang>.mp3
    E:\\temp\\tutorial\\out\\voice\\<chapter>\\timing.json
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

try:
    import edge_tts
except ImportError:  # pragma: no cover
    sys.exit("edge-tts is not installed.  pip install edge-tts")


REPO = Path(__file__).resolve().parents[2]
CHAPTERS_DIR = REPO / "scripts" / "tutorial" / "chapters"
TUTORIAL_ROOT = Path(os.environ.get("ROKAR_TUTORIAL_ROOT", r"E:\temp\tutorial"))
OUT_DIR = TUTORIAL_ROOT / "out"
VOICE_DIR = OUT_DIR / "voice"
TIMELINE_DIR = OUT_DIR / "chapters"

# The two voices of the tutorial.  Asad is the Urdu voice, Ryan the English one.
VOICES = {
    "en": "en-GB-RyanNeural",
    "ur": "ur-PK-AsadNeural",
}

# A little air after every narration, so two steps never run into each other.
GAP = 0.40

# How far the speech may be squeezed before the video is stretched instead.
# (edge-tts understands "+10%" / "-10%" style rates.)
RATE = os.environ.get("TUTORIAL_TTS_RATE", "+0%")


# ── helpers ──────────────────────────────────────────────────────────────────
def ffprobe_path() -> str:
    """The ffprobe binary that ships with ffprobe-static in node_modules."""
    for plat in ("win32/x64", "win32/ia32", "linux/x64", "darwin/x64"):
        for exe in ("ffprobe.exe", "ffprobe"):
            p = REPO / "node_modules" / "ffprobe-static" / "bin" / plat / exe
            if p.exists():
                return str(p)
    found = shutil.which("ffprobe")
    if found:
        return found
    sys.exit("ffprobe was not found (ffprobe-static is not installed?)")


FFPROBE = ffprobe_path()


def probe_duration(path: Path) -> float:
    """The real duration of a media file, read from ffprobe."""
    out = subprocess.run(
        [
            FFPROBE,
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    return round(float(out.stdout.strip()), 3)


def text_hash(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:12]


def chapter_files() -> list[Path]:
    return sorted(CHAPTERS_DIR.glob("*.json"))


def load_chapter(path: Path) -> dict:
    with path.open(encoding="utf-8") as fh:
        return json.load(fh)


def load_timeline(chapter_id: str) -> dict | None:
    p = TIMELINE_DIR / f"{chapter_id}.timeline.json"
    if not p.exists():
        return None
    with p.open(encoding="utf-8") as fh:
        return json.load(fh)


# ── synthesis ────────────────────────────────────────────────────────────────
async def synth(text: str, voice: str, rate: str, out: Path) -> None:
    """One edge-tts clip.  Written straight to disk, no temporary file."""
    comm = edge_tts.Communicate(text, voice, rate=rate)
    tmp = out.with_suffix(".part.mp3")
    await comm.save(str(tmp))
    tmp.replace(out)


async def synth_all(jobs: list[tuple[str, str, str, Path]]) -> None:
    """Synthesise a batch, one file at a time (edge-tts is happier serially)."""
    for n, (chapter, label, voice, out) in enumerate(jobs, 1):
        out.parent.mkdir(parents=True, exist_ok=True)
        for attempt in range(3):
            try:
                # `label` carries the language ("07.en" / "07.ur"), so the two
                # voices of one step never read each other's text.
                await synth(TEXT_CACHE[(chapter, label)], voice, RATE, out)
                # The hash is written IMMEDIATELY, so a run that is interrupted
                # half way through resumes instead of synthesising everything
                # again.
                out.with_suffix(".hash").write_text(
                    text_hash(TEXT_CACHE[(chapter, label)]), encoding="utf-8"
                )
                print(
                    f"   [{n}/{len(jobs)}] {chapter} {label} ({voice}) "
                    f"{out.stat().st_size // 1024} KB",
                    flush=True,
                )
                break
            except Exception as exc:  # pragma: no cover - network hiccup
                if attempt == 2:
                    raise
                print(f"   ! retry {chapter} {label}: {exc}", flush=True)
                await asyncio.sleep(2 + attempt * 2)


TEXT_CACHE: dict[tuple[str, str], str] = {}


# ── the timing plan ──────────────────────────────────────────────────────────
def build_plan(chapter: dict, timeline: dict | None) -> dict:
    """
    Per language: the list of segments the compose script has to build.

    A segment is one recorded step:
        raw_start / raw_end   where it lives in the raw recording
        length                 how long it is in the finished video
        audio                  the mp3 that plays over it (may be empty)
        audio_len              the real length of that mp3
        caption                the short on-screen caption of this step
    """
    steps = chapter["steps"]
    if timeline:
        raw = timeline["steps"]
        video_duration = float(timeline.get("video_duration") or 0)
    else:
        raw = []
        video_duration = 0.0

    # the raw window of every step (t_start/t_end come from the recorder)
    windows: list[tuple[float, float]] = []
    for i, _ in enumerate(steps):
        if i < len(raw):
            windows.append((float(raw[i].get("t_start", 0)), float(raw[i].get("t_end", 0))))
        else:
            windows.append((0.0, 0.0))

    plan: dict = {
        "id": chapter["id"],
        "title": chapter["title"],
        "chapter_number": chapter.get("chapter_number"),
        "video": timeline.get("video") if timeline else None,
        "video_duration": video_duration,
        "languages": {},
    }

    for lang, voice in VOICES.items():
        segments = []
        cursor = 0.0
        for i, step in enumerate(steps):
            text = step.get(f"narration_{lang}") or ""
            mp3 = None
            audio_len = 0.0
            if text:
                name = f"{i + 1:02d}.{lang}.mp3"
                mp3 = f"voice/{chapter['id']}/{name}"
                audio_len = probe_duration(VOICE_DIR / chapter["id"] / name)
            raw_start, raw_end = windows[i]
            window = max(0.0, raw_end - raw_start)
            needed = audio_len + (GAP if audio_len else 0.0)
            length = max(window, needed)
            segments.append(
                {
                    "index": i + 1,
                    "action": step.get("action"),
                    "raw_start": round(raw_start, 3),
                    "raw_end": round(raw_end, 3),
                    "window": round(window, 3),
                    "length": round(length, 3),
                    "extend": round(max(0.0, length - window), 3),
                    "start": round(cursor, 3),
                    "audio": mp3,
                    "audio_len": audio_len,
                    "overflow": round(max(0.0, needed - window), 3),
                    "caption": step.get(f"caption_{lang}") or "",
                    "caption_en": step.get("caption_en") or "",
                    "caption_roman_urdu": step.get("caption_roman_urdu") or "",
                    "key_label": step.get("key_label"),
                    "narration": text,
                }
            )
            cursor += length

        # the tail of the recording that no step covers
        tail_start = windows[-1][1] if windows else 0.0
        if video_duration > tail_start + 0.05:
            tail = video_duration - tail_start
            segments.append(
                {
                    "index": len(steps) + 1,
                    "action": "tail",
                    "raw_start": round(tail_start, 3),
                    "raw_end": round(video_duration, 3),
                    "window": round(tail, 3),
                    "length": round(tail, 3),
                    "extend": 0.0,
                    "start": round(cursor, 3),
                    "audio": None,
                    "audio_len": 0.0,
                    "overflow": 0.0,
                    "caption": "",
                    "caption_en": "",
                    "caption_roman_urdu": "",
                    "key_label": None,
                    "narration": "",
                }
            )
            cursor += tail

        plan["languages"][lang] = {
            "voice": voice,
            "rate": RATE,
            "duration": round(cursor, 3),
            "segments": segments,
        }

    return plan


# ── main ─────────────────────────────────────────────────────────────────────
def main() -> int:
    # The report prints Urdu text; the Windows console defaults to cp1252.
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except AttributeError:  # pragma: no cover
        pass
    ap = argparse.ArgumentParser()
    ap.add_argument("--chapter", help="only this chapter (01..14)")
    ap.add_argument("--report", action="store_true", help="only print the fit report")
    args = ap.parse_args()

    files = chapter_files()
    if args.chapter:
        files = [f for f in files if f.name.startswith(f"{args.chapter}-")]
    if not files:
        print("no chapters found", file=sys.stderr)
        return 1

    VOICE_DIR.mkdir(parents=True, exist_ok=True)

    # ── 1. synthesise ─────────────────────────────────────────────────────────
    if not args.report:
        jobs: list[tuple[str, str, str, Path]] = []
        for f in files:
            chapter = load_chapter(f)
            cid = chapter["id"]
            for i, step in enumerate(chapter["steps"]):
                for lang, voice in VOICES.items():
                    text = step.get(f"narration_{lang}") or ""
                    if not text:
                        continue
                    out = VOICE_DIR / cid / f"{i + 1:02d}.{lang}.mp3"
                    h = text_hash(text)
                    if out.exists() and out.with_suffix(".hash").exists():
                        if out.with_suffix(".hash").read_text().strip() == h:
                            continue
                    TEXT_CACHE[(cid, f"{i + 1:02d}.{lang}")] = text
                    jobs.append((cid, f"{i + 1:02d}.{lang}", voice, out))
        if jobs:
            print(f"synthesising {len(jobs)} clips with edge-tts…", flush=True)
            asyncio.run(synth_all(jobs))

    # ── 2. the timing plan + the fit report ──────────────────────────────────
    print()
    print("chapter                 lang  steps  audio   video   overflow")
    print("-" * 72)
    total_over = 0
    for f in files:
        chapter = load_chapter(f)
        cid = chapter["id"]
        timeline = load_timeline(cid)
        if timeline is None:
            print(f"{cid:22}  -- no raw recording yet, skipped")
            continue
        plan = build_plan(chapter, timeline)
        (VOICE_DIR / cid).mkdir(parents=True, exist_ok=True)
        with (VOICE_DIR / cid / "timing.json").open("w", encoding="utf-8") as fh:
            json.dump(plan, fh, indent=2, ensure_ascii=False)

        for lang in VOICES:
            segs = plan["languages"][lang]["segments"]
            audio = sum(s["audio_len"] for s in segs)
            over = [s for s in segs if s["overflow"] > 0.5]
            total_over += len(over)
            print(
                f"{cid:22}  {lang}   {len(segs):5}  {audio:6.1f}s  "
                f"{plan['languages'][lang]['duration']:6.1f}s  {len(over):7}"
            )
            for s in over:
                print(
                    f"      step {s['index']:>2}  window {s['window']:5.1f}s  "
                    f"audio {s['audio_len']:5.1f}s  over {s['overflow']:5.1f}s  "
                    f"{s['narration'][:60]}…"
                )

    print("-" * 72)
    print(f"steps whose narration is longer than their screen time: {total_over}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
