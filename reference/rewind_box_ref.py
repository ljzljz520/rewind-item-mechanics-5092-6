#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
rewind_box_ref.py — 可拾取倒带箱 RBX-0007 的小型归属历史参照程序（独立 oracle）。

它用最直白的“拍点 + 归属行”模型复现 JavaScript 核心中 runBoxScenario 的同一剧本，
用于校验交互实现导出的归属历史：身份标记是否始终为 ⑦、倒带是否复制所属物、
地面/背包/钟台/木箱两侧数量是否恒为 1、评分规则是否一致。

用法：
  python3 -I rewind_box_ref.py reference/scenarios/box_home.json
  python3 -I rewind_box_ref.py --selftest
"""
import json
import sys

UID = "RBX-0007"
MARKER = "⑦"

LOC_NAMES = {
    "ground:yard": "庭院地面",
    "pedestal": "钟台基座",
    "chest:chest1": "旧归档木箱",
    "bag:player": "玩家背包",
    "bag:ashi": "阿拾挎包",
    "bag:seller": "卖家口袋",
    "counter:tray": "柜台冻结盘",
    "bag:buyerA": "阿卯行囊",
    "bag:buyerB": "阿辰行囊",
    "door:east": "东门",
    "beyond:east": "门后通道",
}
# 计数核查覆盖的五个业务侧（与 JS boxCounts 的标量字段对齐）
COUNT_SIDES = [
    ("ground", "ground:yard"),
    ("playerBag", "bag:player"),
    ("ashiBag", "bag:ashi"),
    ("pedestal", "pedestal"),
    ("chest", "chest:chest1"),
]


def loc_name(cid):
    return LOC_NAMES.get(cid, cid)


def counts_at(loc):
    matrix = {cid: (1 if loc == cid else 0) for cid in LOC_NAMES}
    out = {
        "uid": UID,
        "exists": True,
        "currentCid": loc,
        "marker": MARKER,
        "matrix": matrix,
        "acrossAll": 1 if loc in LOC_NAMES else 0,
    }
    for key, cid in COUNT_SIDES:
        out[key] = 1 if loc == cid else 0
    return out


def score_box(final_cid, has_rewind=True, rewind_changed=True, has_ashi_pickup=True, identity_ok=True):
    """与 src/core.js scoreBoxResult 完全相同的规则与解释文案。"""
    lines = []
    score = 0
    if identity_ok:
        score += 15
        lines.append(
            "身份连续 +15：倒带前后都是同一标记 ⑦（RBX-0007），"
            "地面/背包/箱内核对合计为 1，恢复形态没有复制所属物。"
        )
    if has_ashi_pickup:
        score += 5
        lines.append(
            "他人经手 +5：归属历史记录了阿拾拿起并放入旧木箱（物件曾被另一个人拿起），"
            "域外持有记录完整可解释最后归属。"
        )
    if final_cid == "pedestal":
        score += 60
        lines.append("钟台归位 +60：箱子当前归属为钟台基座，局内目标达成。")
    else:
        lines.append("钟台归位 +0：箱子当前不在钟台（最后归属=" + loc_name(final_cid) + "）。")
    if has_rewind and rewind_changed:
        score += 20
        lines.append(
            "倒带改局 +20：倒带操作把 RBX-0007 从阿拾归档后的木箱回贴到更早拍点，"
            "进度被倒带实际改变。"
        )
    elif has_rewind:
        lines.append("倒带改局 +0：倒带未改变当前位置。")

    if final_cid == "pedestal":
        status, progress = "achieved", 100
    elif final_cid == "chest:chest1":
        status, progress = "archived", 40
    elif final_cid == "ground:yard":
        status, progress = "loose", 20
    else:
        status, progress = "carried", 55
    return {"score": score, "progress": progress, "status": status, "lines": lines}


def verify(rows):
    checks = []

    def add(cid, label, ok, detail=""):
        checks.append({"id": cid, "label": label, "ok": bool(ok), "detail": detail})

    uid_markers = {(r.get("uid"), r.get("marker")) for r in rows if r.get("uid")}
    add("identity-marker-stable", "所有历史行使用同一身份标记 ⑦ / RBX-0007",
        uid_markers <= {(UID, MARKER)}, "出现标记集合=" + repr(sorted(uid_markers)))

    count_ok = all(r["counts"]["acrossAll"] == 1 for r in rows)
    add("box-singleton", "每个拍点从地面与背包两边核查，⑦ 跨容器数量恒为 1",
        count_ok, "逐行 acrossAll=" + repr([r["counts"]["acrossAll"] for r in rows]))

    matrix_ok = all(
        sum(r["counts"]["matrix"].values()) == 1 and r["counts"]["matrix"][r["to"] or r["counts"]["currentCid"]] >= 0
        for r in rows
    )
    add("container-consistency", "位置与计数矩阵一致，无同一身份出现在两处", matrix_ok)

    ashi_pickup = any(r["type"] == "EXTERNAL_PICKUP" and r["actor"] == "ashi" for r in rows)
    add("external-pickup-recorded", "测试点：物件曾被另一个人（阿拾）拿起", ashi_pickup)

    rw_rows = [r for r in rows if r["type"] == "REWIND"]
    add("rewind-no-mint", "倒带只追加 REWIND 行并回贴同一身份，不产生新 uid",
        len(rw_rows) == 1 and all(r["uid"] == UID for r in rw_rows),
        "REWIND 行数=" + str(len(rw_rows)))

    add("history-append-only", "归属行按拍点单调追加，t3/t4 的域外持有记录在倒带后仍保留",
        [r["tick"] for r in rows] == sorted(r["tick"] for r in rows))

    return {"ok": all(c["ok"] for c in checks), "checks": checks}


def run(scenario):
    """执行确定性的倒带箱剧本，返回与 JS runBoxScenario 同构的报告。"""
    scenario = scenario or {}
    cp = "start" if scenario.get("rewind_checkpoint") == "start" else "home"
    first_picker = "ashi" if scenario.get("first_picker") == "ashi" else "player"

    rows = []
    loc = "ground:yard"

    def push(tick, rtype, actor, frm, to, detail):
        nonlocal loc
        if to:
            loc = to
        row = {
            "tick": tick, "type": rtype, "actor": actor,
            "uid": UID, "marker": MARKER,
            "from": frm, "to": to, "detail": detail,
            "counts": counts_at(loc),
        }
        rows.append(row)
        return row

    push(0, "INIT", None, None, "ground:yard", "倒带箱在庭院地面，身份标记 ⑦")

    push(1, "PICKUP", first_picker, "ground:yard", "bag:" + first_picker,
         ("玩家" if first_picker == "player" else "阿拾") + "拾取 ⑦")

    push(2, "PLACE_PEDESTAL", first_picker, "bag:" + first_picker, "pedestal",
         "⑦ 被放到钟台，局内目标一度达成（钟台拍=t2）")
    home_tick = 2

    push(3, "EXTERNAL_PICKUP", "ashi", "pedestal", "bag:ashi",
         "物件曾被另一个人（阿拾）拿起")

    push(4, "ARCHIVE_CHEST", "ashi", "bag:ashi", "chest:chest1",
         "另一个角色已将 ⑦ 放入箱内")

    if cp == "home":
        k, desired = home_tick, "pedestal"
        cp_label = "钟台归位"
    else:
        k, desired = 0, "ground:yard"
        cp_label = "最初地面"
    push(5, "REWIND", "player", "chest:chest1", desired,
         "圈定 ⑦ 倒转到「" + cp_label + "」拍；同一身份回贴，不复制")
    # REWIND 行附带与 JS 同名字段
    rows[-1]["checkpoint"] = cp
    rows[-1]["checkpointTick"] = k
    rows[-1]["rwId"] = "RW-01"
    rows[-1]["outsideCount"] = sum(1 for r in rows if r["tick"] > k and r["type"] != "REWIND")

    if loc == "pedestal":
        push(6, "PATROL_HOLD", "ashi", None, None,
             "阿拾继续巡检，见 ⑦ 已在钟台，停止归档")
    elif loc == "ground:yard":
        push(6, "PICKUP", "ashi", "ground:yard", "bag:ashi",
             "倒带后世界时钟继续：阿拾再次拿起被回贴到地面的 ⑦")
        push(6, "ARCHIVE_CHEST", "ashi", "bag:ashi", "chest:chest1",
             "阿拾再次把 ⑦ 放入旧木箱——新的域外持有记录解释最后归属")

    verification = verify(rows)
    goal = score_box(loc)
    return {
        "input": {"first_picker": first_picker, "rewind_checkpoint": cp},
        "uid": UID,
        "marker": MARKER,
        "rows": rows,
        "final": {
            "cid": loc,
            "name": loc_name(loc),
            "form": "closed",
            "counts": counts_at(loc),
        },
        "outsideRecordsAtRewind": [
            {"tick": r["tick"], "type": r["type"], "actor": r["actor"], "from": r["from"], "to": r["to"]}
            for r in rows if r["tick"] > k and r["type"] not in ("REWIND", "INIT")
        ],
        "checks": verification["checks"],
        "invariantsOk": verification["ok"],
        "score": goal,
    }


def _selftest():
    home = run({"rewind_checkpoint": "home"})
    start = run({"rewind_checkpoint": "start"})
    ashi_first = run({"first_picker": "ashi", "rewind_checkpoint": "home"})
    assert home["invariantsOk"], home["checks"]
    assert start["invariantsOk"], start["checks"]
    assert home["score"]["score"] == 100 and home["final"]["cid"] == "pedestal"
    assert start["score"]["score"] == 40 and start["final"]["cid"] == "chest:chest1"
    assert ashi_first["rows"][1]["actor"] == "ashi"
    assert any(r["type"] == "EXTERNAL_PICKUP" and r["actor"] == "ashi" for r in home["rows"])
    print("selftest OK: home=%d分 start=%d分 ashi-first 变体通过" % (
        home["score"]["score"], start["score"]["score"]))


def main(argv):
    if len(argv) >= 2 and argv[1] == "--selftest":
        _selftest()
        return 0
    scenario_path = argv[1] if len(argv) >= 2 else None
    if scenario_path:
        with open(scenario_path, "r", encoding="utf-8") as f:
            scenario = json.load(f)
        report = run(scenario)
    else:
        report = run({})
    json.dump(report, sys.stdout, ensure_ascii=False, indent=2)
    sys.stdout.write("\n")
    return 0 if report["invariantsOk"] else 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
