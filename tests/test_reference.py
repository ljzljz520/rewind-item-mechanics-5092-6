#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""rewind_box_ref 的单元测试 + 与 JS 夹具的归属历史交叉校验。"""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "reference"))

import rewind_box_ref as ref  # noqa: E402


class BoxReferenceTests(unittest.TestCase):
    def test_home_variant_full_goal(self):
        r = ref.run({"rewind_checkpoint": "home"})
        self.assertTrue(r["invariantsOk"], r["checks"])
        self.assertEqual(r["final"]["cid"], "pedestal")
        self.assertEqual(r["score"]["score"], 100)
        self.assertEqual(r["score"]["status"], "achieved")
        for row in r["rows"]:
            self.assertEqual(row["uid"], "RBX-0007")
            self.assertEqual(row["marker"], "⑦")
            self.assertEqual(row["counts"]["acrossAll"], 1)

    def test_start_variant_one_input_change(self):
        a = ref.run({"rewind_checkpoint": "home"})
        b = ref.run({"rewind_checkpoint": "start"})
        self.assertTrue(b["invariantsOk"])
        self.assertEqual(b["final"]["cid"], "chest:chest1")
        self.assertEqual(b["score"]["score"], 40)
        rw = [x for x in b["rows"] if x["type"] == "REWIND"][0]
        self.assertEqual(rw["to"], "ground:yard")
        # 倒带后阿拾继续行动，再次拿起并入箱（t3 为 EXTERNAL_PICKUP，t6 为 PICKUP）
        self.assertGreaterEqual(
            sum(1 for x in b["rows"]
                if x["actor"] == "ashi" and x["type"] in ("PICKUP", "EXTERNAL_PICKUP")
                and x["to"] == "bag:ashi"), 2)

    def test_other_person_pickup_recorded(self):
        r = ref.run({"rewind_checkpoint": "home"})
        ext = [x for x in r["rows"] if x["type"] == "EXTERNAL_PICKUP"]
        self.assertEqual(len(ext), 1)
        self.assertEqual(ext[0]["actor"], "ashi")
        self.assertEqual(ext[0]["from"], "pedestal")
        self.assertEqual(ext[0]["to"], "bag:ashi")
        chest = [x for x in r["rows"] if x["type"] == "ARCHIVE_CHEST"]
        self.assertTrue(chest and chest[0]["to"] == "chest:chest1")

    def test_first_picker_can_be_other_actor(self):
        r = ref.run({"first_picker": "ashi", "rewind_checkpoint": "home"})
        self.assertTrue(r["invariantsOk"])
        self.assertEqual(r["rows"][1]["actor"], "ashi")
        self.assertEqual(r["rows"][1]["to"], "bag:ashi")

    def test_ground_and_backpack_counts_complement(self):
        r = ref.run({"rewind_checkpoint": "home"})
        by_type = {x["type"]: x for x in r["rows"]}
        # t1 拾取后：地面 0、玩家背包 1
        pick = r["rows"][1]
        self.assertEqual(pick["counts"]["ground"], 0)
        self.assertEqual(pick["counts"]["playerBag"], 1)
        # t2 上钟台后：钟台 1，两侧背包 0
        place = r["rows"][2]
        self.assertEqual(place["counts"]["pedestal"], 1)
        self.assertEqual(place["counts"]["playerBag"], 0)
        self.assertEqual(place["counts"]["ashiBag"], 0)
        # t4 入箱后：木箱 1
        archive = r["rows"][4]
        self.assertEqual(archive["counts"]["chest"], 1)
        self.assertEqual(archive["counts"]["pedestal"], 0)

    def test_cross_check_against_js_fixture(self):
        fixture = ROOT / "tests" / "fixtures" / "box_history_js.json"
        if not fixture.exists():
            self.skipTest("先运行 node tools/dump_box_fixture.js 生成夹具")
        js = json.loads(fixture.read_text(encoding="utf-8"))
        py = ref.run(json.loads((ROOT / "reference" / "scenarios" / "box_home.json").read_text(encoding="utf-8")))
        self.assertEqual(len(js["rows"]), len(py["rows"]))
        for jr, pr in zip(js["rows"], py["rows"]):
            for field in ("tick", "type", "actor", "from", "to", "detail"):
                self.assertEqual(jr.get(field), pr.get(field), "行 %s 字段 %s" % (jr["type"], field))
            for field in ("ground", "playerBag", "ashiBag", "pedestal", "chest", "acrossAll"):
                self.assertEqual(jr["counts"][field], pr["counts"][field])
        self.assertEqual(js["score"]["score"], py["score"]["score"])
        self.assertEqual(js["score"]["lines"], py["score"]["lines"])
        self.assertTrue(js["invariantsOk"] and py["invariantsOk"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
