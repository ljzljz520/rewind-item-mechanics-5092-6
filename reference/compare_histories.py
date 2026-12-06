#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
compare_histories.py — 只改可拾取倒带箱子的一处输入，并排核对归属历史。

默认并排运行 reference/scenarios/box_home.json 与 box_start.json：
两份输入仅 rewind_checkpoint 一个字段不同。也可用 --change key=value 在基线输入上
只覆盖一处输入后对照。

退出码：0 表示两份历史的不变量都成立且输入确实只改了一处；否则非 0。
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import rewind_box_ref as ref  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SCEN_DIR = ROOT / "reference" / "scenarios"

COL_W = [4, 20, 12, 34]


def load(path):
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def diff_inputs(a, b):
    keys = set(a) | set(b)
    changed = {k: (a.get(k), b.get(k)) for k in keys if a.get(k) != b.get(k)}
    return changed


def short_flow(row):
    frm = ref.loc_name(row["from"]) if row.get("from") else "—"
    to = ref.loc_name(row["to"]) if row.get("to") else "—"
    return frm + " → " + to


def print_side_by_side(ra, rb, ia, ib):
    print("=" * 118)
    print("可拾取倒带箱 RBX-0007（标记 ⑦）归属历史并排核对")
    print("=" * 118)
    print("输入 A：" + json.dumps(ia, ensure_ascii=False) + "   得分 " + str(ra["score"]["score"]) +
          "（" + ra["score"]["status"] + "）最终：" + ra["final"]["name"])
    print("输入 B：" + json.dumps(ib, ensure_ascii=False) + "   得分 " + str(rb["score"]["score"]) +
          "（" + rb["score"]["status"] + "）最终：" + rb["final"]["name"])
    changed = diff_inputs(ia, ib)
    if len(changed) == 1:
        k, (va, vb) = next(iter(changed.items()))
        print("唯一改动的输入：%s : %r  →  %r" % (k, va, vb))
    else:
        print("⚠ 输入差异字段：" + json.dumps(changed, ensure_ascii=False))
    print("-" * 118)

    header = ["拍", "事件", "行为人", "归属（左 A / 右 B）"]
    left_rows = ra["rows"]
    right_rows = rb["rows"]
    n = max(len(left_rows), len(right_rows))
    diff_idx = set()
    for i in range(n):
        la = left_rows[i] if i < len(left_rows) else None
        lb = right_rows[i] if i < len(right_rows) else None
        if la is not None and lb is not None:
            sig = lambda r: (r["tick"], r["type"], r["actor"], r["from"], r["to"])
            if sig(la) != sig(lb):
                diff_idx.add(i)

    def cell(row):
        if row is None:
            return ["", "", "", "—"]
        return [str(row["tick"]), row["type"], row["actor"] or "—", short_flow(row)]

    def fmt_side(c):
        return "t%-2s %-18s %-10s %s" % (c[0], c[1], c[2], c[3])

    for i in range(n):
        ca, cb = cell(left_rows[i] if i < len(left_rows) else None), cell(right_rows[i] if i < len(right_rows) else None)
        mark = " *" if i in diff_idx else "  "
        print(("行%02d%s " % (i + 1, mark)) + fmt_side(ca).ljust(72) + "│ " + fmt_side(cb))
    print("-" * 118)
    for tag, r in (("A", ra), ("B", rb)):
        c = r["final"]["counts"]
        print("列 %s 数量核查：地面=%d 玩家背包=%d 阿拾挎包=%d 钟台=%d 木箱=%d 跨容器合计=%d ｜ 不变量：%s" % (
            tag, c["ground"], c["playerBag"], c["ashiBag"], c["pedestal"], c["chest"],
            c["acrossAll"], "全部通过" if r["invariantsOk"] else "存在异常"))
        print("列 %s 得分解释：" % tag)
        for line in r["score"]["lines"]:
            print("   · " + line)
    print("=" * 118)
    print("* 标记行表示两栏在该对齐位置的归属记录不同（由唯一输入改动传播所致）。")


def main():
    ap = argparse.ArgumentParser(description="倒带箱归属历史并排核对（只改一处输入）")
    ap.add_argument("--a", default=str(SCEN_DIR / "box_home.json"), help="左栏输入 JSON")
    ap.add_argument("--b", default=str(SCEN_DIR / "box_start.json"), help="右栏输入 JSON")
    ap.add_argument("--change", action="append", default=[],
                    help="在 --a 基线之上只覆盖一处输入，形如 rewind_checkpoint=start（可多次但默认仅一处）")
    args = ap.parse_args()

    ia = load(args.a)
    ib = load(args.b)
    for override in args.change:
        if "=" not in override:
            print("--change 需要 key=value", file=sys.stderr)
            return 2
        k, v = override.split("=", 1)
        if v in ("home", "start", "player", "ashi"):
            pass
        ib = dict(ia)
        ib[k] = v

    ra = ref.run(ia)
    rb = ref.run(ib)
    print_side_by_side(ra, rb, ia, ib)

    changed = diff_inputs(ia, ib)
    ok = ra["invariantsOk"] and rb["invariantsOk"]
    if len(changed) != 1:
        print("校验失败：两次输入必须恰好相差一个字段，实际差异：%s" % json.dumps(changed, ensure_ascii=False))
        ok = False
    if not any(r["type"] == "EXTERNAL_PICKUP" and r["actor"] == "ashi" for r in ra["rows"] + rb["rows"]):
        print("校验失败：缺少“物件曾被另一个人拿起”记录")
        ok = False
    print("并排核对结论：" + ("PASS —— 一处输入改动被历史准确记录，且无复制、数量守恒" if ok else "FAIL"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
