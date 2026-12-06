#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
cross_check.py — 用 Python 小型参照程序校验 JS 交互核心导出的归属历史夹具。

先运行 `npm run fixture`（或 node tools/dump_box_fixture.js）生成
tests/fixtures/box_history_js.json，再运行本脚本。
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "reference"))
import rewind_box_ref as ref  # noqa: E402

FIXTURE = ROOT / "tests" / "fixtures" / "box_history_js.json"
SCENARIO = ROOT / "reference" / "scenarios" / "box_home.json"

ROW_FIELDS = ("tick", "type", "actor", "uid", "marker", "from", "to", "detail")
COUNT_FIELDS = ("ground", "playerBag", "ashiBag", "pedestal", "chest", "acrossAll", "currentCid", "marker")
SCORE_FIELDS = ("score", "progress", "status", "lines")


def main():
    if not FIXTURE.exists():
        print("缺少夹具 %s；请先运行：node tools/dump_box_fixture.js" % FIXTURE)
        return 2
    with open(FIXTURE, "r", encoding="utf-8") as f:
        js = json.load(f)
    with open(SCENARIO, "r", encoding="utf-8") as f:
        scenario = json.load(f)
    py = ref.run(scenario)

    failures = []

    if js.get("uid") != py["uid"] or js.get("marker") != py["marker"]:
        failures.append("身份标记不一致 js=%s/%s py=%s/%s" % (js.get("uid"), js.get("marker"), py["uid"], py["marker"]))

    if len(js["rows"]) != len(py["rows"]):
        failures.append("历史行数不一致 js=%d py=%d" % (len(js["rows"]), len(py["rows"])))

    for i, (jr, pr) in enumerate(zip(js["rows"], py["rows"])):
        for field in ROW_FIELDS:
            jv, pv = jr.get(field), pr.get(field)
            if jv != pv:
                failures.append("第 %d 行字段 %s 不一致：js=%r py=%r" % (i, field, jv, pv))
        for field in COUNT_FIELDS:
            jc = (jr.get("counts") or {}).get(field)
            pc = (pr.get("counts") or {}).get(field)
            if jc != pc:
                failures.append("第 %d 行计数 %s 不一致：js=%r py=%r" % (i, field, jc, pc))

    for field in COUNT_FIELDS:
        jv = (js.get("final") or {}).get("counts", {}).get(field)
        pv = py["final"]["counts"].get(field)
        if jv != pv:
            failures.append("最终计数 %s 不一致：js=%r py=%r" % (field, jv, pv))
    if js.get("final", {}).get("cid") != py["final"]["cid"]:
        failures.append("最终归属不一致 js=%s py=%s" % (js.get("final", {}).get("cid"), py["final"]["cid"]))

    for field in SCORE_FIELDS:
        if (js.get("score") or {}).get(field) != py["score"].get(field):
            failures.append("评分字段 %s 不一致：js=%r py=%r" % (field, (js.get("score") or {}).get(field), py["score"].get(field)))

    if bool(js.get("invariantsOk")) != bool(py["invariantsOk"]):
        failures.append("不变量结论不一致 js=%s py=%s" % (js.get("invariantsOk"), py["invariantsOk"]))

    print("JS 夹具行数=%d 最终=%s 评分=%s；Python 参照行数=%d 最终=%s 评分=%s" % (
        len(js["rows"]), js["final"]["cid"], js["score"]["score"],
        len(py["rows"]), py["final"]["cid"], py["score"]["score"]))
    if failures:
        print("交叉校验 FAIL：")
        for msg in failures[:40]:
            print("  - " + msg)
        return 1
    print("交叉校验 PASS：归属历史逐行、逐拍计数、最终归属、评分与不变量完全一致（同一身份 ⑦ 未被复制）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
