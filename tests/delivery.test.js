'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');

const SCEN_DIR = path.join(__dirname, '..', 'reference', 'scenarios');
const loadSample = (name) => JSON.parse(fs.readFileSync(path.join(SCEN_DIR, name), 'utf8'));

test('时间商铺金路径：同一复制品先被借出后被转赠，收据只附货架号', () => {
  const r = C.runDeliveryScenario({ custody_clock: 3 });
  assert.equal(r.invariantsOk, true, JSON.stringify(r.checks.filter((c) => !c.ok)));
  assert.equal(r.outcome, 'gifted');
  assert.equal(r.outcomeLabel, '已转赠新客');
  const copyRows = r.rows.filter((x) => x.uid === C.SHOP_COPY_UID);
  assert.ok(copyRows.length >= 3, '同一复制品贯穿借出/归还/转赠');
  for (const row of copyRows) assert.equal(row.uid, 'COPY-7', '全程同一身份，未铸造副本');
  const lendIdx = r.rows.findIndex((x) => x.type === 'LEND');
  const giftIdx = r.rows.findIndex((x) => x.type === 'GIFT');
  assert.ok(lendIdx >= 0 && giftIdx > lendIdx, '先被借出、后被转赠');
  for (const rc of r.receipts) {
    assert.ok(rc.shelf, '收据必须附货架号');
    assert.equal('uid' in rc, false, '收据只附货架号，不附身份 uid');
  }
  assert.equal(r.handover.to, 'bag:buyerB');
  assert.equal(r.handover.tick, 4, '角色交接点在转赠拍');
});

test('两份样件只差一处区域钟读数：架上代存 vs 已转赠新客', () => {
  const shelfIn = loadSample('delivery_shelf.json');
  const giftedIn = loadSample('delivery_gifted.json');
  const diffKeys = Object.keys({ ...shelfIn, ...giftedIn }).filter((k) => shelfIn[k] !== giftedIn[k]);
  assert.deepEqual(diffKeys, ['custody_clock'], '样件之间只允许差一处区域钟读数');

  const shelf = C.runDeliveryScenario(shelfIn);
  assert.equal(shelf.invariantsOk, true);
  assert.equal(shelf.outcome, 'custody');
  assert.equal(shelf.outcomeLabel, '架上代存');
  assert.equal(shelf.giftBasis, null, '架上代存不留转赠依据');
  assert.equal(shelf.handover.to, 'shelf:1', '复制品留在代存货架');
  assert.equal(shelf.verify.ok, false);
  assert.ok(shelf.verify.reasons.some((x) => x.includes('借出窗口') || x.includes('不在代存货架')));

  const gifted = C.runDeliveryScenario(giftedIn);
  assert.equal(gifted.invariantsOk, true);
  assert.equal(gifted.outcome, 'gifted');
  assert.ok(gifted.giftBasis, '已转赠新客必须留下当时的依据');
  assert.equal(gifted.giftBasis.cabinet, 'shelf:1');
  assert.equal(gifted.giftBasis.custodyClock, 3);
  assert.ok(gifted.giftBasis.receiptId && gifted.giftBasis.ledgerId);
  // 调换一处区域钟读数，角色交接点随之改变
  assert.notEqual(shelf.handover.tick, gifted.handover.tick);
  assert.notEqual(shelf.handover.to, gifted.handover.to);
});

test('验收：可用钥匙的柜号（账本货架与实柜钥匙一致才可用）', () => {
  const w = C.createWorld();
  C.openTimeShop(w);
  let acc = C.shopAcceptance(w);
  assert.equal(acc.usable, false, '账本尚无代存登记时无可用钥匙');
  C.lendCopy(w, 'buyerA');
  acc = C.shopAcceptance(w);
  assert.equal(acc.cabinet, 'shelf:1', '可用钥匙的柜号 = 壹号陈列柜');
  assert.equal(acc.keyUid, 'KEY-1');
  assert.equal(acc.keys.find((k) => k.uid === 'KEY-2').usable, false, '贰号柜钥匙对本委托不可用');
  const v = C.verifyConsignment(w, 1);
  assert.equal(v.keyCabinet, 'shelf:1');
});

test('同价≠同物：借本未归时受赠人不能拿走借本；归还后凭收据完成过户', () => {
  const w = C.createWorld();
  C.openTimeShop(w);
  C.lendCopy(w, 'buyerA');
  assert.throws(() => C.giftCopy(w, 'buyerB'), /借本未归|同价≠同物/, '借本未归不得过户');
  assert.equal(w.objects.get(C.SHOP_COPY_UID).loc.cid, 'bag:buyerA', '借本仍在借阅人手中');
  C.returnCopy(w);
  C.consignVoucher(w, 'ashi');
  const g = C.giftCopy(w, 'buyerB');
  assert.equal(g.ok, true, '有收据的交易必须能完成，不能拒绝所有过户');
  assert.equal(w.objects.get(C.SHOP_COPY_UID).loc.cid, 'bag:buyerB');
  assert.ok(C.checkInvariants(w).ok);
});

test('区域钟读数落在借出窗口：暂缓过户（架上代存），调换读数后完成', () => {
  const w = C.createWorld();
  C.openTimeShop(w);
  C.lendCopy(w, 'buyerA');
  C.step(w, 1);
  C.consignVoucher(w, 'ashi');
  C.step(w, 1);
  C.returnCopy(w);
  const hold = C.giftCopy(w, 'buyerB', { custodyClock: 1 });
  assert.equal(hold.ok, false);
  assert.equal(w.shop.outcome, 'custody');
  assert.equal(w.objects.get(C.SHOP_COPY_UID).loc.cid, 'shelf:1', '暂缓时复制品留在货架');
  const go = C.giftCopy(w, 'buyerB', { custodyClock: 2 });
  assert.equal(go.ok, true, '调换区域钟读数后同一笔有收据的交易可以完成');
  assert.equal(w.shop.outcome, 'gifted');
  assert.ok(C.checkInvariants(w).ok);
});

test('寄售凭证交给另一角色：未交凭证时账本与实柜之间的身份核对不通过', () => {
  const w = C.createWorld();
  C.openTimeShop(w);
  C.lendCopy(w, 'buyerA');
  C.returnCopy(w);
  const hold = C.giftCopy(w, 'buyerB', { custodyClock: 3 });
  assert.equal(hold.ok, false, '寄售凭证未交给另一角色，验证不通过');
  assert.ok(hold.verify.reasons.some((x) => x.includes('寄售凭证')));
  C.consignVoucher(w, 'ashi');
  assert.equal(C.giftCopy(w, 'buyerB', { custodyClock: 3 }).ok, true);
  assert.equal(w.objects.get(C.SHOP_VOUCHER_UID).loc.cid, 'bag:ashi');
});

test('门口经过先后单独成册：集市与商铺剧本都有次序记录', () => {
  const r = C.runDeliveryScenario({ custody_clock: 3 });
  assert.deepEqual(r.doorPassages.map((p) => [p.order, p.actor]), [[1, 'buyerA'], [2, 'buyerB']]);
  assert.ok(r.doorPassages[1].tick >= r.doorPassages[0].tick);

  const w = C.createWorld();
  C.runMarketToGate(w);
  C.rewindSellerPocket(w);
  C.resolveCompensate(w);
  C.step(w, 3);
  const ps = C.doorPassages(w);
  assert.deepEqual(ps.map((p) => p.actor), ['buyerA', 'buyerB'], '集市两位买家经过门口的先后');
  assert.deepEqual(ps.map((p) => p.order), [1, 2]);
  assert.ok(C.checkInvariants(w).ok);
});

test('已转赠新客：当时的依据留档（收据＋账本＋可用钥匙柜号＋区域钟读数）', () => {
  const w = C.createWorld();
  C.openTimeShop(w);
  C.lendCopy(w, 'buyerA');
  C.consignVoucher(w, 'ashi');
  C.returnCopy(w);
  const g = C.giftCopy(w, 'buyerB', { custodyClock: 3 });
  const b = g.basis;
  assert.equal(b.receiptId, 'RC-3');
  assert.equal(b.ledgerId, 'SL-3');
  assert.equal(b.cabinet, 'shelf:1');
  assert.equal(b.keyUid, 'KEY-1');
  assert.equal(b.custodyClock, 3);
  assert.equal(b.recipient, 'buyerB');
  assert.equal(b.voucherKeeper, 'ashi');
  const chk = C.checkInvariants(w);
  assert.ok(chk.checks.find((c) => c.id === 'shop-gift-basis').ok);
  assert.ok(chk.checks.find((c) => c.id === 'shop-receipt-shelf-only').ok);
});
