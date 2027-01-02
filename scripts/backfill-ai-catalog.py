#!/usr/bin/env python3
"""Fill every business in the directory with a cover photo and a catalogue.

The plan itself is built by scripts/ai-catalog-plan.mjs (one deterministic
source of truth, shared with the app and the tests). This script only moves
bytes: it reads the live businesses, asks Node for the plan, and upserts

  * businesses.data.coverPhoto / coverPosition / coverFamily
  * products rows, id ``ai:<shop>:<n>``, 4-6 per business with their own photo
    and a naira price

It is idempotent: the same business always produces the same rows, so a re-run
updates instead of duplicating.

Usage:
    python3 scripts/backfill-ai-catalog.py --dry-run
    python3 scripts/backfill-ai-catalog.py
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGE_SIZE = 1000


def load_env() -> dict[str, str]:
    env: dict[str, str] = {}
    for candidate in (ROOT / ".env", ROOT / ".env.local"):
        if not candidate.exists():
            continue
        for line in candidate.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            env.setdefault(key.strip(), value.strip().strip('"').strip("'"))
    for key, value in os.environ.items():
        if key.startswith("SUPABASE_"):
            env[key] = value
    return env


def fetch_businesses(env: dict[str, str]) -> list[dict]:
    base = env["SUPABASE_URL"].rstrip("/")
    key = env["SUPABASE_ANON_KEY"]
    rows: list[dict] = []
    offset = 0
    while True:
        query = urllib.parse.urlencode({
            "select": "id,data",
            "order": "id.asc",
            "limit": PAGE_SIZE,
            "offset": offset,
        })
        request = urllib.request.Request(
            f"{base}/rest/v1/businesses?{query}",
            headers={"apikey": key, "Authorization": f"Bearer {key}"},
        )
        with urllib.request.urlopen(request, timeout=60) as response:
            page = json.load(response)
        for row in page:
            data = row.get("data") or {}
            rows.append({"id": row.get("id"), **data})
        if len(page) < PAGE_SIZE:
            break
        offset += PAGE_SIZE
    return rows


def build_plan(businesses: list[dict]) -> dict:
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as handle:
        json.dump(businesses, handle)
        path = handle.name
    try:
        output = subprocess.run(
            ["node", str(ROOT / "scripts" / "ai-catalog-plan.mjs"), path],
            check=True, capture_output=True, text=True,
        ).stdout
    finally:
        os.unlink(path)
    return json.loads(output)


def apply_plan(plan: dict, env: dict[str, str], dry_run: bool) -> dict:
    entries = plan["entries"]
    rows = plan["rows"]
    summary = {"businesses": len(entries), "products": len(rows), "written": 0}
    if dry_run:
        return summary
    # Imported after the dry-run return so planning never needs the driver.
    import psycopg

    covers = [
        {
            "id": entry["id"],
            "patch": {
                "coverPhoto": entry["coverPhoto"],
                "coverPosition": entry["coverPosition"],
                "coverFamily": entry["coverFamily"],
            },
        }
        for entry in entries if entry["id"]
    ]
    products = [
        {"id": row["id"], "data": row["data"], "created_at": row.get("createdAt")}
        for row in rows
    ]

    connection = psycopg.connect(
        host=env["SUPABASE_DB_HOST"], port=5432, user=env["SUPABASE_DB_USER"],
        password=env["SUPABASE_DB_PASSWORD"], dbname="postgres", connect_timeout=20,
    )
    try:
        with connection.cursor() as cursor:
            # One round trip per set: the pooler is in eu-west-1, so a statement
            # per row would spend minutes on latency alone.
            cursor.execute(
                """
                update public.businesses b
                   set data = b.data || c.patch,
                       updated_at = now()
                  from jsonb_to_recordset(%s::jsonb) as c(id text, patch jsonb)
                 where b.id = c.id
                """,
                (json.dumps(covers),),
            )
            summary["covers"] = cursor.rowcount
            cursor.execute(
                """
                insert into public.products (id, data, created_at, updated_at)
                select c.id, c.data, coalesce(c.created_at, now()), coalesce(c.created_at, now())
                  from jsonb_to_recordset(%s::jsonb) as c(id text, data jsonb, created_at timestamptz)
                on conflict (id) do update
                   set data = excluded.data,
                       created_at = excluded.created_at,
                       updated_at = now()
                """,
                (json.dumps(products),),
            )
            summary["written"] = cursor.rowcount
        connection.commit()
    finally:
        connection.close()
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="plan only, write nothing")
    parser.add_argument("--limit", type=int, default=0, help="only the first N businesses")
    args = parser.parse_args()

    env = load_env()
    for key in ("SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_DB_HOST", "SUPABASE_DB_USER", "SUPABASE_DB_PASSWORD"):
        if not env.get(key):
            print(f"missing {key} (put it in .env)", file=sys.stderr)
            return 2

    businesses = fetch_businesses(env)
    if args.limit:
        businesses = businesses[: args.limit]
    print(f"read {len(businesses)} businesses")

    plan = build_plan(businesses)
    summary = apply_plan(plan, env, args.dry_run)
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
