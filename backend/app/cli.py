"""Command-line checkpoint for the off-site pipeline.

    python -m app.cli 600519            # fetch news + community, print rows and dedup stats
    python -m app.cli 600519 --twice    # run the pipeline twice: 2nd run must insert 0 rows
    python -m app.cli 600519 --raw      # also print the raw (uncleaned) text next to the clean text
"""

import argparse
import sys

from app.services import offsite

SOURCES = ("news", "social")


def run_once(code: str, keyword: str, show_raw: bool, sort: str) -> int:
    total = 0
    for kind in SOURCES:
        # Bypass the 20s refresh throttle so repeated CLI runs genuinely re-fetch.
        offsite.REFRESH_MIN_AGE = 0
        data = offsite.get_offsite(kind, code, keyword, refresh=True, sort=sort)
        stats = data["stats"] or {"fetched": 0, "inserted": 0, "skipped": 0}
        print(f"\n== {kind}: fetched={stats['fetched']} inserted={stats['inserted']} "
              f"skipped(dedup/filtered)={stats['skipped']} stored_visible={len(data['items'])}")
        for number, item in enumerate(data["items"], 1):
            total += 1
            print(f"{number:>2}. [{item['published_at'] or '-'}] {item['title'][:60]}  (hot={item['hot_score']})")
            print(f"    {item['publisher']} · {item['url']}")
            if show_raw:
                print(f"    RAW  : {item['raw_text'][:160]!r}")
            print(f"    CLEAN: {item['clean_text'][:160]!r}")
    return total


def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch real off-site A-share text and store it")
    parser.add_argument("code", help="six-digit stock code, e.g. 600519")
    parser.add_argument("-q", "--keyword", default="", help="optional keyword filter")
    parser.add_argument("--raw", action="store_true", help="print raw text too")
    parser.add_argument("--twice", action="store_true", help="run twice to prove idempotent dedup")
    parser.add_argument("--sort", choices=sorted(offsite.SORTS), default="time")
    args = parser.parse_args()
    try:
        total = run_once(args.code, args.keyword, args.raw, args.sort)
        if args.twice:
            print("\n######## second run (expect inserted=0) ########")
            run_once(args.code, args.keyword, args.raw, args.sort)
    except (ValueError, offsite.OffsiteUnavailable) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print(f"\nTotal items shown on first run: {total}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
