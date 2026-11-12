#!/usr/bin/env python3
"""Apply a SQL migration file to the hosted Supabase project.

Runs through the platform API using the Supabase CLI's access token, so the database
password is never needed. The file is split into statements that respect dollar-quoting
and string literals, because a function body is full of semicolons that are not the end
of a statement.

    scripts/apply-migration.py supabase/migrations/0011_news_articles.sql
"""

import json, subprocess, sys, urllib.request

REF = "iqqstfjjxotornwmhgmq"
API = f"https://api.supabase.com/v1/projects/{REF}/database/query"

TOKEN = subprocess.run(
    ["security", "find-generic-password", "-s", "Supabase CLI", "-a", "supabase", "-w"],
    capture_output=True, text=True).stdout.strip()


def split_statements(sql: str):
    """Split on semicolons that end a statement, ignoring those inside quotes."""
    statements, buf = [], []
    i, n = 0, len(sql)
    in_single = in_double = in_line = in_block = False
    dollar_tag = None
    while i < n:
        c = sql[i]
        nxt = sql[i + 1] if i + 1 < n else ""
        if dollar_tag:
            if sql.startswith(dollar_tag, i):
                buf.append(dollar_tag)
                i += len(dollar_tag)
                dollar_tag = None
                continue
            buf.append(c)
            i += 1
            continue
        if in_line:
            buf.append(c)
            if c == "\n":
                in_line = False
            i += 1
            continue
        if in_block:
            buf.append(c)
            if c == "*" and nxt == "/":
                buf.append(nxt)
                i += 2
                in_block = False
                continue
            i += 1
            continue
        if in_single:
            buf.append(c)
            if c == "'":
                if nxt == "'":
                    buf.append(nxt)
                    i += 2
                    continue
                in_single = False
            i += 1
            continue
        if in_double:
            buf.append(c)
            if c == '"':
                in_double = False
            i += 1
            continue
        if c == "-" and nxt == "-":
            in_line = True
            buf.append(c)
            i += 1
            continue
        if c == "/" and nxt == "*":
            in_block = True
            buf.append(c)
            i += 1
            continue
        if c == "'":
            in_single = True
            buf.append(c)
            i += 1
            continue
        if c == '"':
            in_double = True
            buf.append(c)
            i += 1
            continue
        if c == "$":
            end = sql.find("$", i + 1)
            if end != -1 and all(ch.isalnum() or ch == "_" for ch in sql[i + 1:end]):
                dollar_tag = sql[i:end + 1]
                buf.append(dollar_tag)
                i = end + 1
                continue
        if c == ";":
            statements.append("".join(buf))
            buf = []
            i += 1
            continue
        buf.append(c)
        i += 1
    if "".join(buf).strip():
        statements.append("".join(buf))
    return [s.strip() for s in statements if s.strip()]


def run(sql: str):
    body = json.dumps({"query": sql}).encode()
    req = urllib.request.Request(
        API, data=body, method="POST",
        headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as resp:
            return json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        return {"__error__": e.read().decode()}


def main():
    path = sys.argv[1]
    sql = open(path, encoding="utf-8").read()
    statements = split_statements(sql)
    print(f"{path}: {len(statements)} statements")
    failed = 0
    for index, statement in enumerate(statements, 1):
        result = run(statement)
        if isinstance(result, dict) and result.get("__error__"):
            failed += 1
            head = statement.strip().splitlines()[0][:100]
            print(f"  [{index}] FAILED: {head}")
            print(f"      {result['__error__'][:600]}")
        else:
            head = statement.strip().splitlines()[0][:80]
            print(f"  [{index}] ok: {head}")
    print("failed:", failed)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
