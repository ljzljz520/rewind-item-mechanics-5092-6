'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');

test('倒带箱 home 剧本：同一身份 ⑦ 贯穿，逐拍地面/背包计数恒为 1，得分 100', () => {
  const r = C.runBoxScenario({ rewind_checkpoint: 'home' });
  assert.equal(r.invariantsOk, true, JSON.stringify(r.checks.filter((c) => !c.ok)));
  assert.equal(r.uid, 'RBX-0007');
  assert.equal(r.marker, '⑦');
  assert.equal(r.final.cid, 'pedestal');
  assert.equal(r.score.score, 100);
  assert.equal(r.score.status, 'achieved');
  for (const row of r.rows) {
    assert.equal(row.counts.acrossAll, 1, 'row t' + row.tick + ' 数量必须为 1');
    assert.equal(row.uid, 'RBX-0007');
    assert.equal(row.marker, '⑦');
  }
  const rewindRow = r.rows.find((x) => x.type === 'REWIND');
  assert.ok(rewindRow, '必须有倒带行');
  assert.equal(rewindRow.from, 'chest:chest1');
  assert.equal(rewindRow.to, 'pedestal');
  assert.ok(r.rows.some((x) => x.type === 'EXTERNAL_PICKUP' && x.actor === 'ashi'), '必须记录另一个人阿拾拿起');
  assert.ok(r.rows.some((x) => x.type === 'ARCHIVE_CHEST' && x.actor === 'ashi'), '必须记录阿拾放入箱内');
  assert.ok(r.rows.some((x) => x.type === 'PATROL_HOLD'), '钟台归位后阿拾巡检停留');
});

test('倒带箱 start 剧本（只改一处输入）：回贴地面后阿拾再次收走，最终归属木箱，仍无复制', () => {
  const a = C.runBoxScenario({ rewind_checkpoint: 'home' });
  const b = C.runBoxScenario({ rewind_checkpoint: 'start' });
  assert.equal(b.invariantsOk, true);
  assert.equal(b.final.cid, 'chest:chest1');
  assert.equal(b.score.score, 40);
  assert.equal(b.score.status, 'archived');
  const rw = b.rows.find((x) => x.type === 'REWIND');
  assert.equal(rw.to, 'ground:yard');
  assert.ok(b.rows.filter((x) => x.actor === 'ashi' && (x.type === 'PICKUP' || x.type === 'EXTERNAL_PICKUP') && x.to === 'bag:ashi').length >= 2,
    '倒带后世界继续，阿拾再次拿起');
  for (const row of b.rows) assert.equal(row.counts.acrossAll, 1);
  // 两份输入仅一个字段不同
  assert.deepEqual({ ...a.input, rewind_checkpoint: b.input.rewind_checkpoint }, b.input);
  assert.notEqual(a.input.rewind_checkpoint, b.input.rewind_checkpoint);
});

test('地面与背包两边核查：拾取/放下过程中数量互补且身份唯一', () => {
  const w = C.createWorld();
  let box = C.boxCounts(w);
  assert.equal(box.ground, 1);
  assert.equal(box.playerBag, 0);
  assert.equal(box.acrossAll, 1);

  assert.equal(C.playerPickupBox(w), true);
  box = C.boxCounts(w);
  assert.equal(box.ground, 0);
  assert.equal(box.playerBag, 1);
  assert.equal(box.acrossAll, 1);
  assert.equal(w.objects.get(C.BOX_UID).loc.cid, 'bag:player');

  assert.equal(C.playerDropBox(w), true);
  box = C.boxCounts(w);
  assert.equal(box.ground, 1);
  assert.equal(box.playerBag, 0);
  assert.equal(box.acrossAll, 1);
});

test('集市 A 单：买家消耗令牌开门，通行资格有凭证，资金守恒', () => {
  const w = C.createWorld();
  C.startMarketAct(w);
  C.step(w, 4); // t1..t4: A 付款/入账结算/消耗开门/B 议价
  assert.equal(w.door.open, true);
  assert.equal(w.passes.buyerA, true);
  assert.equal(w.passEvidence.buyerA.kind, 'consumed-token');
  assert.equal(w.objects.get('TOK-A').form, 'consumed');
  assert.equal(w.money.accounts['wallet:seller'], 10);
  assert.equal(C.indicators(w).spendable.total, 20);
  assert.ok(C.checkInvariants(w).ok);
});

test('证据不足中间状态：B 单货款冻结、台账晚一拍未发布，倒回卖家口袋后产生争议且域外记录保留', () => {
  const w = C.createWorld();
  assert.equal(C.runMarketToGate(w), true);
  assert.equal(w.market.phase, 'B-paid');
  assert.equal(w.tick, 5);
  const ev = C.marketEvidence(w);
  assert.equal(ev.orderB.frozen, 10);
  assert.equal(ev.orderB.published, false, '柜台 B 记录必须晚一拍，此刻未发布');
  assert.equal(w.objects.get('TOK-B').loc.cid, 'bag:buyerB', 'B 已从卖家口袋取得令牌');

  const report = C.rewindSellerPocket(w);
  assert.equal(w.market.phase, 'disputed');
  assert.deepEqual(report.moves, [{ uid: 'TOK-B', from: 'bag:buyerB', to: 'bag:seller' }]);
  assert.ok(report.outsideRecords.length >= 2, '交付/回贴记录都在历史中保留');
  const tokBHistory = w.objects.get('TOK-B').history.map((h) => h.kind + ':' + (h.to || ''));
  assert.ok(tokBHistory.some((x) => x.includes('bag:buyerB')), '买家接过令牌的域外持有记录不被删除');

  C.step(w, 1); // 晚一拍：台账到达
  assert.equal(C.marketEvidence(w).orderB.published, true);
  assert.equal(C.indicators(w).spendable.total, 20);
  // 倒带本身不复制：令牌身份仍只有两件
  assert.equal(C.indicators(w).items.tokenIdentities, 2);
});

test('抉择一：补偿交易 → 对账交割、同一 TOK-B 给阿辰消耗、通行凭证成立、付款守恒', () => {
  const w = C.createWorld();
  C.runMarketToGate(w);
  C.rewindSellerPocket(w);
  const report = C.resolveCompensate(w);
  assert.equal(w.market.phase, 'settled');
  assert.equal(w.money.accounts['frozen:orderB'], 0);
  assert.equal(w.money.accounts['wallet:seller'], 20, '卖家可花 = A单10 + B单结算10');
  assert.equal(w.money.accounts['wallet:buyerB'], 0);
  assert.equal(w.objects.get('TOK-B').loc.cid, 'bag:buyerB');
  assert.equal(C.indicators(w).spendable.total, 20);

  C.step(w, 3); // 阿辰在门旁消耗
  const chk = C.checkInvariants(w);
  assert.ok(chk.ok, JSON.stringify(chk.failed));
  assert.equal(w.passes.buyerB, true);
  assert.equal(w.passEvidence.buyerB.kind, 'consumed-token');
  assert.equal(w.objects.get('TOK-B').form, 'consumed');
  assert.equal(w.people.get('buyerB').x, 96);
  // 两件令牌都被消耗，但身份件数仍是 2，没有复制
  assert.equal(C.indicators(w).items.tokenIdentities, 2);
  assert.equal(C.indicators(w).items.consumedTokens, 2);
  assert.equal(w.jobs.length, 0, '幂等门旁尝试不应留下重试任务');
});

test('抉择二：拒绝跨越 → 撤单退款、TOK-B 留卖家口袋、阿辰无通行并折返', () => {
  const w = C.createWorld();
  C.runMarketToGate(w);
  C.rewindSellerPocket(w);
  C.resolveRefuse(w);
  assert.equal(w.market.phase, 'cancelled');
  assert.equal(w.money.accounts['frozen:orderB'], 0);
  assert.equal(w.money.accounts['wallet:buyerB'], 10, '冻结款原路退回');
  assert.equal(w.money.accounts['wallet:seller'], 10, '卖家只有 A 单的 10');
  assert.equal(w.objects.get('TOK-B').loc.cid, C.MARKET_DOMAIN);
  assert.equal(w.passes.buyerB, false);
  C.step(w, 3);
  const chk = C.checkInvariants(w);
  assert.ok(chk.ok, JSON.stringify(chk.failed));
  assert.equal(w.people.get('buyerB').x, 82, '阿辰折返集市');
  assert.ok(w.log.some((e) => e.kind === 'B_TURN_BACK'));
});

test('错误补偿注入被三件套与守恒检查同时识破，撤销后恢复', () => {
  const w = C.createWorld();
  C.runMarketToGate(w);
  C.rewindSellerPocket(w);
  const chk = C.applyWrongCompensation(w);
  assert.equal(chk.ok, false);
  const ids = chk.failed.map((c) => c.id);
  assert.ok(ids.includes('token-set'), '道具件数揭示复制');
  assert.ok(ids.includes('money-conservation'), '可花余额/总额揭示虚增');
  assert.ok(ids.includes('pass-evidence-B'), '通行资格无消耗凭证');
  const ind = C.indicators(w);
  assert.equal(ind.items.tokenIdentities, 3);
  assert.deepEqual(ind.items.extraIdentities, ['TOK-B-COPY']);
  assert.equal(ind.spendable.total, 30);
  assert.equal(ind.passage.buyerB.ok, false);
  assert.equal(ind.passage.buyerB.evidence.kind, 'wrong-free-grant');

  const after = C.undoWrongCompensation(w);
  assert.ok(after.ok, JSON.stringify(after.failed));
  assert.equal(C.indicators(w).spendable.total, 20);
  assert.equal(C.indicators(w).items.tokenIdentities, 2);
  assert.equal(w.passes.buyerB, false);
});

test('集市在较晚时钟拍开启时，倒回检查点动态绑定 B 交易前拍点，不误回 A 单', () => {
  const w = C.createWorld();
  C.step(w, 20);
  assert.equal(C.runMarketToGate(w), true);
  assert.equal(w.market.beforeBTick, 24);
  const report = C.rewindSellerPocket(w);
  assert.deepEqual(report.moves, [{ uid: 'TOK-B', from: 'bag:buyerB', to: 'bag:seller' }]);
  assert.equal(w.objects.get('TOK-A').loc.cid, 'door:east', 'A 单令牌已在门旁，不被倒回域波及');
  C.resolveRefuse(w);
  C.step(w, 3);
  assert.ok(C.checkInvariants(w).ok);
});

test('庭院交互金路径：拾取→钟台→阿拾归档→倒回钟台拍→目标 100 且无复制', () => {
  const w = C.createWorld();
  assert.ok(C.playerPickupBox(w));
  assert.ok(C.playerPlaceBoxPedestal(w));
  const homeTick = w.yard.homeTick;
  assert.equal(homeTick, 0); // 动作在同一拍内完成；检查点按事件重放仍指向钟台状态
  C.scheduleYardArchival(w);
  C.step(w, 6);
  assert.equal(w.objects.get(C.BOX_UID).loc.cid, 'chest:chest1');
  assert.ok(w.yard.ashied);

  const cps = C.checkpointsFor(w, { kind: 'object', uid: C.BOX_UID });
  assert.ok(cps.some((c) => c.locCid === 'pedestal'));
  const r = C.rewindNode(w, { kind: 'object', uid: C.BOX_UID }, homeTick);
  assert.deepEqual(r.moves, [{ uid: C.BOX_UID, from: 'chest:chest1', to: 'pedestal' }]);
  const goal = C.liveBoxGoal(w);
  assert.equal(goal.score, 100);
  assert.equal(goal.status, 'achieved');
  assert.ok(C.checkInvariants(w).ok);

  C.schedule(w, 2, () => C.ashiPatrolReaction(w));
  C.step(w, 3);
  assert.equal(w.objects.get(C.BOX_UID).loc.cid, 'pedestal', '阿拾见归位后停留，不重复归档');
  assert.ok(C.checkInvariants(w).ok);
});

test('checkpointsFor 卖家口袋在 B 交易前只有 TOK-B（A 单已交割）', () => {
  const w = C.createWorld();
  C.runMarketToGate(w);
  const cps = C.checkpointsFor(w, { kind: 'container', cid: C.MARKET_DOMAIN });
  const beforeB = cps.find((c) => c.tick === w.market.beforeBTick);
  assert.ok(beforeB);
  assert.deepEqual(beforeB.members, ['TOK-B']);
});
