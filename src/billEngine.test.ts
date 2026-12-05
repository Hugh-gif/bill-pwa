import { describe, expect, it } from 'vitest';
import { BlobWriter, Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js';
import * as XLSX from 'xlsx';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  decodeCsvBytes,
  normalizeDateCell,
  parseAmountToCents,
  parseBillFileBytes,
  parseCsvRfc4180,
} from './billParser';
import {
  applyTriageDecision,
  buildMonthlySummaryCsv,
  buildTriageGroups,
  computeMonthlyStats,
  getAvailableMonths,
  getTriageCategorySections,
  processBillBatch,
  updateSingleTransactionCategory,
} from './classifier';
import { getMockBillFiles } from './mockData';
import { parseBackupJson, serializeBackupJson } from './storage';
import { formatCents, makeRuleKey, type MerchantRule, type RawBillRow } from './types';

describe('Bill PWA Core Parser, Refund State Machine, Classifier & Math Engine', () => {
  it('handles integer-cent parsing and formatting without JS floating-point drift', () => {
    expect(parseAmountToCents('¥1,280.50')).toBe(128050);
    expect(parseAmountToCents('￥19.99 ')).toBe(1999);
    expect(parseAmountToCents('-42.80')).toBe(4280);
    expect(parseAmountToCents(0.1 + 0.2)).toBe(30);
    expect(formatCents(1999)).toBe('19.99');
    expect(formatCents(-128050, { withSymbol: true })).toBe('-¥1,280.50');
    expect(formatCents(30, { showSign: true })).toBe('+0.30');
  });

  it('decodes UTF-8 with BOM and automatically falls back to GB18030 for Alipay GBK bytes', () => {
    const utf8Bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('交易时间,交易对方')]);
    expect(decodeCsvBytes(utf8Bom)).toBe('交易时间,交易对方');

    // GBK/GB18030 encoded bytes for "交易时间,收/支,金额"
    // 交(BD BB) 易(D2 D7) 时(CA B1) 间(BC E4) ,(2C) 收(CA D5) /(2F) 支(D6 A7) ,(2C) 金(BD F0) 额(B6 EE)
    const gbBytes = new Uint8Array([
      0xbd, 0xbb, 0xd2, 0xd7, 0xca, 0xb1, 0xbc, 0xe4,
      0x2c,
      0xca, 0xd5, 0x2f, 0xd6, 0xa7,
      0x2c,
      0xbd, 0xf0, 0xb6, 0xee,
    ]);
    expect(decodeCsvBytes(gbBytes)).toBe('交易时间,收/支,金额');
  });

  it('parses RFC 4180 CSV with quoted commas, escaped quotes, trailing spaces, and tabs', () => {
    const csv = '交易时间  ,交易对方\t,商品说明,收/支,金额\r\n2026-03-01 09:00:00  ,"瑞幸,徐家汇店 ","""大杯""拿铁,去冰",支出  ,29.90\t\r\n';
    const rows = parseCsvRfc4180(csv);
    expect(rows[0]).toEqual(['交易时间', '交易对方', '商品说明', '收/支', '金额']);
    expect(rows[1]).toEqual(['2026-03-01 09:00:00', '瑞幸,徐家汇店', '"大杯"拿铁,去冰', '支出', '29.90']);
  });

  it('parses SheetJS .xlsx supporting strings, numbers, and Excel serial dates', async () => {
    // Excel date serial 46082.5 -> 2026-03-01 12:00:00
    const serialDate = 46082.5;
    expect(normalizeDateCell(serialDate)).toBe('2026-03-01 12:00:00');

    const aoa: unknown[][] = [
      ['微信支付账单明细'],
      ['导出时间：2026-04-01'],
      ['交易时间', '交易类型', '交易对方', '商品', '收/支', '金额(元)', '支付方式', '当前状态', '交易单号', '商户单号', '备注'],
      [serialDate, '商户消费', 'Supabase', 'Pro Cloud', '支出', 180.5, '招商银行', '支付成功', 'XLSX001', 'M1', ''],
      ['2026/3/2 8:5:9', '商户消费', '山姆会员店', '鲜奶', '支出', '¥99.90', '零钱', '支付成功', 'XLSX002', 'M2', ''],
      ['共2笔汇总行', '', '', '', '', '', '', '', '', '', ''],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    const xlsxBytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));

    const tables = await parseBillFileBytes('wechat_bill.xlsx', xlsxBytes);
    expect(tables).toHaveLength(1);
    expect(tables[0].platform).toBe('wechat');
    expect(tables[0].rows).toHaveLength(2);
    expect(tables[0].skippedInvalidRows).toBe(1);
    expect(tables[0].rows[0].tradeTime).toBe('2026-03-01 12:00:00');
    expect(tables[0].rows[0].amountCents).toBe(18050);
    expect(tables[0].rows[1].tradeTime).toBe('2026-03-02 08:05:09');
    expect(tables[0].rows[1].amountCents).toBe(9990);
  });

  it('extracts password-protected .zip bills on main thread and reports invalid password', async () => {
    const csvContent = new TextEncoder().encode(
      '微信支付账单明细\n交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号\n2026-03-05 10:00:00,商户消费,ALDI奥乐齐,早餐,支出,¥35.60,零钱,支付成功,ZIP001\n',
    );
    const blobWriter = new BlobWriter('application/zip');
    const zipWriter = new ZipWriter(blobWriter, { useWebWorkers: false });
    await zipWriter.add('wechat_202603.csv', new Uint8ArrayReader(csvContent), {
      password: '654321',
      useWebWorkers: false,
    });
    const zipBlob = await zipWriter.close();
    const zipBytes = new Uint8Array(await zipBlob.arrayBuffer());

    await expect(
      parseBillFileBytes('bill.zip', zipBytes, '000000'),
    ).rejects.toThrow(/密码/);

    const tables = await parseBillFileBytes('bill.zip', zipBytes, '654321');
    expect(tables).toHaveLength(1);
    expect(tables[0].rows).toHaveLength(1);
    expect(tables[0].rows[0].amountCents).toBe(3560);
    expect(tables[0].rows[0].counterparty).toBe('ALDI奥乐齐');
  });

  it('enforces `${counterparty}__${direction}` rule keys and pins special categories on both income & expense triage cards', () => {
    const incomeSections = getTriageCategorySections('income');
    const expenseSections = getTriageCategorySections('expense');

    expect(incomeSections[incomeSections.length - 1].categories).toEqual([
      '伴侣与家人内部往来',
      '中性资金流转',
    ]);
    expect(expenseSections[expenseSections.length - 1].categories).toEqual([
      '伴侣与家人内部往来',
      '中性资金流转',
    ]);

    // Same counterparty "林小雨" gets independent income vs expense rules
    const rules: MerchantRule[] = [
      {
        key: makeRuleKey('林小雨', 'income'),
        counterparty: '林小雨',
        direction: 'income',
        category: '伴侣与家人内部往来',
        updatedAt: 1,
      },
    ];
    const rows: RawBillRow[] = [
      {
        platform: 'wechat',
        tradeTime: '2026-03-10 10:00:00',
        month: '2026-03',
        counterparty: '林小雨',
        product: '转账',
        tradeType: '转账',
        rawDirection: '收入',
        status: '已收钱',
        payMethod: '零钱',
        tradeNo: 'T1',
        merchantNo: '',
        remark: '',
        amountCents: 50000,
      },
      {
        platform: 'wechat',
        tradeTime: '2026-03-11 10:00:00',
        month: '2026-03',
        counterparty: '林小雨',
        product: '转账',
        tradeType: '转账',
        rawDirection: '支出',
        status: '对方已收钱',
        payMethod: '零钱',
        tradeNo: 'T2',
        merchantNo: '',
        remark: '',
        amountCents: 30000,
      },
    ];
    const { newTransactions } = processBillBatch(rows, [], rules, { fileCount: 1 });
    const inc = newTransactions.find((t) => t.tradeNo === 'T1')!;
    const exp = newTransactions.find((t) => t.tradeNo === 'T2')!;

    expect(inc.needsConfirm).toBe(false);
    expect(inc.category).toBe('伴侣与家人内部往来');
    // Expense direction was NOT memorized, so it must enter triage!
    expect(exp.needsConfirm).toBe(true);
    expect(makeRuleKey(exp.counterparty, exp.ruleDirection!)).toBe('林小雨__expense');
  });

  it('matches all Doc 2 keywords with strict income/expense direction scoping and priority', () => {
    const mkRow = (
      tradeNo: string,
      counterparty: string,
      product: string,
      rawDirection: '收入' | '支出',
      amountCents = 8800,
    ): RawBillRow => ({
      platform: 'alipay',
      tradeTime: '2026-03-12 12:00:00',
      month: '2026-03',
      counterparty,
      product,
      tradeType: '商户消费',
      rawDirection,
      status: '交易成功',
      payMethod: '余额宝',
      tradeNo,
      merchantNo: '',
      remark: '',
      amountCents,
    });

    const rows: RawBillRow[] = [
      mkRow('K1', '小红书蒲公英', '广告合作', '收入', 300000),
      // Expense containing 小红书 must NOT be classified into 商单与内容收益 (income only!)
      mkRow('K2', '小红书商城', '买家居好物', '支出', 8900),
      mkRow('K3', 'Vercel Inc', 'Pro Plan', '支出', 14000),
      mkRow('K4', 'Claude AI', 'Subscription', '支出', 14500),
      mkRow('K5', '飞书', '云文档会员', '支出', 6000),
      mkRow('K6', '罗森便利店', '饭团', '支出', 1500),
      mkRow('K7', '享道出行', '专车', '支出', 4200),
      mkRow('K8', '美团单车', '月卡', '支出', 1600),
      mkRow('K9', '萌宠屋', '豆腐猫砂+牵引绳', '支出', 7500),
    ];

    const { newTransactions } = processBillBatch(rows, [], [], { fileCount: 1 });
    const byNo = new Map(newTransactions.map((t) => [t.tradeNo, t]));

    expect(byNo.get('K1')?.category).toBe('商单与内容收益');
    expect(byNo.get('K1')?.needsConfirm).toBe(false);
    expect(byNo.get('K2')?.category).not.toBe('商单与内容收益');
    expect(byNo.get('K2')?.needsConfirm).toBe(true); // >=50 unknown expense -> triage
    expect(byNo.get('K3')?.category).toBe('软件与工具订阅');
    expect(byNo.get('K4')?.category).toBe('软件与工具订阅');
    expect(byNo.get('K5')?.category).toBe('软件与工具订阅');
    expect(byNo.get('K6')?.category).toBe('餐饮外卖与饮品');
    expect(byNo.get('K7')?.category).toBe('日常交通出行');
    expect(byNo.get('K8')?.category).toBe('日常交通出行'); // beats 美团->餐饮
    expect(byNo.get('K9')?.category).toBe('宠物开销');
  });

  it('passes end-to-end mockData pipeline with exact refund math, double-neutral protection, dedup, triage & multi-month stats', async () => {
    const mockFiles = getMockBillFiles();
    const rawRows: RawBillRow[] = [];
    let skippedInvalid = 0;

    for (const f of mockFiles) {
      const parsed = await parseBillFileBytes(f.fileName, f.bytes);
      for (const t of parsed) {
        rawRows.push(...t.rows);
        skippedInvalid += t.skippedInvalidRows;
      }
    }

    // First import
    const { newTransactions: txs, summary } = processBillBatch(rawRows, [], [], {
      fileCount: mockFiles.length,
      skippedInvalidRows: skippedInvalid,
    });

    // Verify unpaid 交易关闭 (淘宝运动水壶店) & Alipay double-neutral original (淘宝数码配件店) were ignored
    expect(txs.find((t) => t.tradeNo === 'ALI202603150006')).toBeUndefined();
    expect(txs.find((t) => t.tradeNo === 'ALI202603100008')).toBeUndefined();

    // Verify Alipay double-"不计收支" refund (ALI202603110007, ¥158.00) is protected as 中性资金流转 (NOT refund_offset!)
    const doubleNeutralRefund = txs.find((t) => t.tradeNo === 'ALI202603110007')!;
    expect(doubleNeutralRefund.kind).toBe('neutral');
    expect(doubleNeutralRefund.category).toBe('中性资金流转');
    expect(summary.doubleNeutralRefundCount).toBe(1);

    // Verify WeChat full refund pair (罗德麦克风官方店 +29900 and -29900 -> net 0)
    const rodeOrig = txs.find((t) => t.tradeNo === 'WX202603120010')!;
    const rodeRefund = txs.find((t) => t.tradeNo === 'WX202603130009')!;
    expect(rodeOrig.kind).toBe('expense');
    expect(rodeOrig.amountCents).toBe(29900);
    expect(rodeRefund.kind).toBe('refund_offset');
    expect(rodeRefund.category).toBe('拍摄与数码器材');
    expect(rodeRefund.matchedExpenseId).toBe(rodeOrig.id);

    // Verify WeChat same-month partial refund pair (迪卡侬网球运动店 +26500 and -6500 -> net 20000)
    const decathlonOrig = txs.find((t) => t.tradeNo === 'WX202603140008')!;
    const decathlonRefund = txs.find((t) => t.tradeNo === 'WX202603150006')!;
    expect(decathlonOrig.kind).toBe('expense');
    expect(decathlonOrig.amountCents).toBe(26500);
    expect(decathlonRefund.kind).toBe('refund_offset');
    expect(decathlonRefund.category).toBe('运动与补剂');
    expect(decathlonRefund.amountCents).toBe(6500);

    // Verify cross-month refund (京东自营百货店 -4500)
    const crossRefund = txs.find((t) => t.tradeNo === 'ALI202603030010')!;
    expect(crossRefund.kind).toBe('refund_offset');
    expect(crossRefund.isCrossMonthRefund).toBe(true);
    expect(crossRefund.category).toBe('其他日常支出');

    // Verify dedup when importing exact same files a second time
    const secondRun = processBillBatch(rawRows, txs, [], {
      fileCount: mockFiles.length,
      skippedInvalidRows: skippedInvalid,
    });
    expect(secondRun.newTransactions).toHaveLength(0);
    expect(secondRun.summary.duplicateCount).toBe(txs.length);
    expect(secondRun.summary.ignoredCount).toBe(skippedInvalid + 2);

    // Verify Triage groups cover BOTH 2026-03 and 2026-02!
    const groups = buildTriageGroups(txs);
    const groupKeys = groups.map((g) => g.key);
    expect(groupKeys).toContain('陈明远__income');
    expect(groupKeys).toContain('林小雨__income');
    expect(groupKeys).toContain('林小雨__expense');
    expect(groupKeys).toContain('宜家家居旗舰店__expense');
    expect(groupKeys).toContain('星光工作室道具店__expense'); // 2026-02 item!

    const chenGroup = groups.find((g) => g.key === '陈明远__income')!;
    expect(chenGroup.count).toBe(2);
    expect(chenGroup.totalCents).toBe(120000);

    // Simulate user completing all triage cards
    let settled = applyTriageDecision(txs, '陈明远__income', '私教课时收入');
    settled = applyTriageDecision(settled, '林小雨__income', '伴侣与家人内部往来');
    settled = applyTriageDecision(settled, '林小雨__expense', '伴侣与家人内部往来');
    settled = applyTriageDecision(settled, '宜家家居旗舰店__expense', '居家日用与采购');
    settled = applyTriageDecision(settled, '星光工作室道具店__expense', '拍摄与数码器材');
    // Adjust cross-month refund target category from 其他日常支出 -> 居家日用与采购
    settled = updateSingleTransactionCategory(settled, crossRefund.id, '居家日用与采购');

    expect(buildTriageGroups(settled)).toHaveLength(0);

    // Verify available months descending
    expect(getAvailableMonths(settled)).toEqual(['2026-03', '2026-02']);

    // Verify EXACT integer-cent March (2026-03) monthly stats!
    const mar = computeMonthlyStats(settled, '2026-03');
    // March effective income: 小红书蒲公英 320000 + 陈明远 120000 = 440000 (林小雨 50000 excluded as partner; refunds NOT counted as income!)
    expect(mar.totalIncomeCents).toBe(440000);
    expect(mar.workIncomeCents).toBe(440000);

    // March gross expenses (excluding 林小雨 32000 partner & 零钱通/双不计收支 neutrals):
    // 餐饮: 美团外卖 4280 + 奥乐齐 6840 + 瑞幸 2990 = 14110
    // 交通: 美团单车 350 + 随申行 600 = 950
    // 宠物: 瑞鹏 21000
    // 运动: 迪卡侬 26500 (-6500 refund => net 20000)
    // 拍摄: 罗德 29900 (-29900 refund => net 0)
    // 软件: OpenAI 14500
    // 居家: 宜家 16800 (-4500 cross-month refund => net 12300)
    // 其他日常: 巷口五金 1850
    // Gross = 14110 + 950 + 21000 + 26500 + 29900 + 14500 + 16800 + 1850 = 125610
    // Refunds = 29900 + 6500 + 4500 = 40900
    // Net Expense = 125610 - 40900 = 84710 (¥847.10)
    expect(mar.grossExpenseCents).toBe(125610);
    expect(mar.totalRefundOffsetCents).toBe(40900);
    expect(mar.totalExpenseCents).toBe(84710);
    expect(mar.netBalanceCents).toBe(440000 - 84710);

    // Work net = workIncome (440000) - workExpense (拍摄 0 + 软件 14500) = 425500
    expect(mar.workExpenseCents).toBe(14500);
    expect(mar.workNetCents).toBe(425500);
    // Personal expense = 84710 - 14500 = 70210
    expect(mar.personalExpenseCents).toBe(70210);
    // Partner flows isolated
    expect(mar.partnerInCents).toBe(50000);
    expect(mar.partnerOutCents).toBe(32000);
    // Neutral flows = 零钱通 200000 + 双不计收支保护 15800 = 215800
    expect(mar.neutralTotalCents).toBe(215800);

    // Verify February (2026-02) stats: 星光道具 18000 (work) + 瑞幸 1990 + T3出行 3250 = 23240
    const feb = computeMonthlyStats(settled, '2026-02');
    expect(feb.totalIncomeCents).toBe(0);
    expect(feb.totalExpenseCents).toBe(23240);
    expect(feb.workExpenseCents).toBe(18000);
    expect(feb.personalExpenseCents).toBe(5240);

    // Verify CSV summary export & JSON backup roundtrip
    const csv = buildMonthlySummaryCsv(mar, settled);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('4,400.00');
    expect(csv).toContain('847.10');

    const backupText = serializeBackupJson(settled, [
      {
        key: '陈明远__income',
        counterparty: '陈明远',
        direction: 'income',
        category: '私教课时收入',
        updatedAt: 123,
      },
    ]);
    const restored = parseBackupJson(backupText);
    expect(restored.transactions).toHaveLength(settled.length);
    expect(restored.rules).toHaveLength(1);
  });

  it('satisfies the zero-upload security redline (no fetch or XMLHttpRequest in src business code)', () => {
    const srcFiles = [
      'types.ts',
      'billParser.ts',
      'classifier.ts',
      'storage.ts',
      'mockData.ts',
      'views.tsx',
      'App.tsx',
      'main.tsx',
    ];
    for (const file of srcFiles) {
      const content = readFileSync(resolve(process.cwd(), 'src', file), 'utf8');
      expect(content).not.toMatch(/\bfetch\s*\(/);
      expect(content).not.toMatch(/\bXMLHttpRequest\b/);
    }
  });
});
