import {
  CATEGORY_GROUP_MAP,
  EXPENSE_CATEGORIES,
  GROUP_LABELS,
  PERSONAL_EXPENSE_CATEGORIES,
  WORK_EXPENSE_CATEGORIES,
  WORK_INCOME_CATEGORIES,
  formatCents,
  isSpecialCategory,
  makeRuleKey,
  type BillTransaction,
  type Category,
  type CategorySummaryItem,
  type ExpenseCategory,
  type FlowDirection,
  type MerchantRule,
  type MonthlyStats,
  type ParseSummary,
  type Platform,
  type RawBillRow,
  type TriageGroup,
} from './types';

const IGNORED_STATUS_KEYWORDS = ['未支付', '解冻成功', '支付失败', '交易取消'];

const NEUTRAL_KEYWORDS = [
  '提现',
  '充值',
  '零钱通',
  '余额宝',
  '信用卡还款',
  '花呗还款',
  '转入',
  '转出',
  '理财',
];

const PERSONAL_TRANSFER_KEYWORDS = [
  '转账',
  '微信红包',
  '二维码收款',
  '群收款',
  '亲友代付',
  '转账红包',
];

const INCOME_KEYWORD_RULES: Array<{ category: Category; keywords: string[] }> = [
  {
    category: '商单与内容收益',
    keywords: ['蒲公英', '小红书', '商单', '广告合作'],
  },
];

// Order matters: more specific terms like 美团单车 and 山姆 precede broader keywords like 美团 and 会员.
const EXPENSE_KEYWORD_RULES: Array<{ category: ExpenseCategory; keywords: string[] }> = [
  {
    category: '日常交通出行',
    keywords: [
      '美团单车',
      '滴滴',
      '高德打车',
      '出行',
      '地铁',
      '公交',
      '铁路12306',
      '12306',
      '哈啰',
      '青桔',
      '打车',
      '随申行',
      '公共交通',
      '享道',
      't3',
    ],
  },
  {
    category: '餐饮外卖与饮品',
    keywords: [
      '美团',
      '饿了么',
      '拉扎斯',
      '瑞幸',
      '星巴克',
      '喜茶',
      '霸王茶姬',
      '古茗',
      '一点点',
      '麦当劳',
      '肯德基',
      '盒马',
      '叮咚买菜',
      '餐厅',
      '食品',
      '餐饮',
      '奶茶',
      '咖啡',
      '奥乐齐',
      'aldi',
      '山姆',
      '全家',
      '罗森',
    ],
  },
  {
    category: '宠物开销',
    keywords: [
      '宠物',
      '狗粮',
      '猫犬',
      '动物医院',
      '兽医',
      '驱虫',
      '瑞鹏',
      '猫砂',
      '罐头',
      '牵引绳',
    ],
  },
  {
    category: '运动与补剂',
    keywords: ['网球', '球馆', '穿线', '康比特', '蛋白', '补剂', '运动', '健身'],
  },
  {
    category: '拍摄与数码器材',
    keywords: ['摄影', '数码', '大疆', '罗德'],
  },
  {
    category: '软件与工具订阅',
    keywords: [
      'supabase',
      'vercel',
      'spaceship',
      'openai',
      'google',
      'claude',
      'apple',
      '飞书',
      '订阅',
      '云服务',
      '会员',
    ],
  },
];

const SMALL_EXPENSE_THRESHOLD_CENTS = 5000; // 50.00 元
const DOUBLE_NEUTRAL_WINDOW_MS = 35 * 24 * 60 * 60 * 1000; // 35 days
const REFUND_MATCH_WINDOW_MS = 45 * 24 * 60 * 60 * 1000; // 45 days

function toTimestamp(tradeTime: string): number {
  const ts = Date.parse(tradeTime.replace(' ', 'T'));
  return Number.isFinite(ts) ? ts : 0;
}

export function makeTransactionId(row: RawBillRow): string {
  if (row.tradeNo) {
    return `${row.platform}__${row.tradeNo}`;
  }
  return `${row.platform}__fallback__${row.tradeTime}__${row.counterparty}__${row.amountCents}__${row.rawDirection}__${row.product}`;
}

function matchesKeyword(haystackLower: string, keyword: string): boolean {
  const kw = keyword.toLowerCase();
  if (kw === 't3') {
    return /(?:^|[^a-z0-9])t3(?:$|[^a-z0-9])/i.test(haystackLower);
  }
  return haystackLower.includes(kw);
}

export function matchExpenseKeyword(row: Pick<RawBillRow, 'counterparty' | 'product' | 'tradeType'>): ExpenseCategory | null {
  const text = `${row.counterparty} ${row.product} ${row.tradeType}`.toLowerCase();
  for (const rule of EXPENSE_KEYWORD_RULES) {
    if (rule.keywords.some((kw) => matchesKeyword(text, kw))) {
      return rule.category;
    }
  }
  return null;
}

export function matchIncomeKeyword(row: Pick<RawBillRow, 'counterparty' | 'product' | 'tradeType'>): Category | null {
  const text = `${row.counterparty} ${row.product} ${row.tradeType}`.toLowerCase();
  for (const rule of INCOME_KEYWORD_RULES) {
    if (rule.keywords.some((kw) => matchesKeyword(text, kw))) {
      return rule.category;
    }
  }
  return null;
}

function isNeutralByKeywords(row: RawBillRow): boolean {
  const text = `${row.tradeType} ${row.product} ${row.counterparty}`;
  return NEUTRAL_KEYWORDS.some((kw) => text.includes(kw));
}

function isPersonalTransfer(row: RawBillRow): boolean {
  const text = `${row.tradeType} ${row.product}`;
  return PERSONAL_TRANSFER_KEYWORDS.some((kw) => text.includes(kw));
}

function isNeutralDirection(rawDirection: string): boolean {
  return rawDirection === '不计收支' || rawDirection === '/' || rawDirection === '';
}

function isIgnoredUnpaidRow(row: RawBillRow): boolean {
  if (IGNORED_STATUS_KEYWORDS.some((kw) => row.status.includes(kw))) {
    return true;
  }
  if (row.status.includes('交易关闭')) {
    // Non-expense closed orders (Alipay unpaid or paid-then-refunded neutral closed orders) have no counted expense.
    if (row.rawDirection !== '支出') return true;
    // Closed expense row with no payment method indicates no real cash deduction.
    if (!row.payMethod || row.payMethod === '/') return true;
  }
  return false;
}

/**
 * Deterministic refund-row predicate (Spec 2 #2):
 * NEVER classifies a `收/支 === '支出'` row as a refund inflow.
 */
export function isIndependentRefundRow(row: RawBillRow): boolean {
  if (row.rawDirection === '支出') return false;

  const statusHit =
    row.status.includes('退款成功') ||
    row.status.includes('已全额退款') ||
    row.status.includes('退款到账') ||
    row.status.includes('已退款');

  const typeHit = row.tradeType.includes('退款') || row.tradeType.includes('退还');
  const productHit = row.product.includes('退款') || row.product.includes('退还');

  return statusHit || typeHit || productHit;
}

function isExpenseCategory(cat: Category): cat is ExpenseCategory {
  return (EXPENSE_CATEGORIES as readonly string[]).includes(cat);
}

interface ClosedNeutralOrder {
  counterparty: string;
  tradeTimeMs: number;
  remainingCents: number;
}

export interface ProcessBatchResult {
  newTransactions: BillTransaction[];
  summary: ParseSummary;
}

/**
 * Process a batch of parsed RawBillRows through deduplication, status filtering,
 * deterministic refund-offset state machine, and 3-tier classification engine.
 */
export function processBillBatch(
  rawRows: RawBillRow[],
  existingTransactions: BillTransaction[],
  rules: MerchantRule[],
  meta: { fileCount: number; skippedInvalidRows?: number; warnings?: string[] },
): ProcessBatchResult {
  const existingIds = new Set(existingTransactions.map((t) => t.id));
  const batchSeenIds = new Set<string>();
  const ruleMap = new Map<string, MerchantRule>();
  for (const r of rules) {
    ruleMap.set(r.key, r);
  }

  let duplicateCount = 0;
  let ignoredCount = meta.skippedInvalidRows ?? 0;
  let refundOffsetCount = 0;
  let doubleNeutralRefundCount = 0;
  let neutralCount = 0;

  // Track closed neutral orders in THIS batch for Alipay double-"不计收支" protection.
  const closedNeutralOrders: ClosedNeutralOrder[] = [];
  const refundCandidates: Array<{ id: string; row: RawBillRow }> = [];
  const batchNonRefundTxs: BillTransaction[] = [];

  // Pass 1: Deduplicate, filter ignored unpaid/closed rows, and classify expenses, incomes, and plain neutrals.
  for (const row of rawRows) {
    const id = makeTransactionId(row);
    if (existingIds.has(id) || batchSeenIds.has(id)) {
      duplicateCount++;
      continue;
    }
    batchSeenIds.add(id);

    // 1. Filter unpaid / closed orders (and capture Alipay "不计收支 + 交易关闭" originals)
    if (isIgnoredUnpaidRow(row)) {
      if (row.status.includes('交易关闭') && isNeutralDirection(row.rawDirection)) {
        closedNeutralOrders.push({
          counterparty: row.counterparty,
          tradeTimeMs: toTimestamp(row.tradeTime),
          remainingCents: row.amountCents,
        });
      }
      ignoredCount++;
      continue;
    }

    // 2. Original expense row: ALWAYS keep as positive expense (+amountCents), even if status mentions 已全额退款 / 已退款(￥xx).
    if (row.rawDirection === '支出') {
      if (isNeutralByKeywords(row)) {
        neutralCount++;
        batchNonRefundTxs.push({
          id,
          platform: row.platform,
          tradeTime: row.tradeTime,
          month: row.month,
          counterparty: row.counterparty,
          product: row.product,
          tradeType: row.tradeType,
          rawDirection: row.rawDirection,
          status: row.status,
          payMethod: row.payMethod,
          tradeNo: row.tradeNo,
          remark: row.remark,
          amountCents: row.amountCents,
          kind: 'neutral',
          category: '中性资金流转',
          needsConfirm: false,
          classifySource: 'system_neutral',
          neutralReason: '命中中性资金流转关键词',
        });
        continue;
      }

      const classified = classifyRegularTransaction(row, 'expense', ruleMap);
      batchNonRefundTxs.push({
        id,
        platform: row.platform,
        tradeTime: row.tradeTime,
        month: row.month,
        counterparty: row.counterparty,
        product: row.product,
        tradeType: row.tradeType,
        rawDirection: row.rawDirection,
        status: row.status,
        payMethod: row.payMethod,
        tradeNo: row.tradeNo,
        remark: row.remark,
        amountCents: row.amountCents,
        kind: 'expense',
        ruleDirection: 'expense',
        category: classified.category,
        needsConfirm: classified.needsConfirm,
        classifySource: classified.source,
      });
      continue;
    }

    // 3. Independent refund row candidate (收/支 !== '支出') -> defer to Pass 2
    if (isIndependentRefundRow(row)) {
      refundCandidates.push({ id, row });
      continue;
    }

    // 4. Plain neutral flows (收/支 is 不计收支 / / / blank, or neutral keywords)
    if (isNeutralDirection(row.rawDirection) || isNeutralByKeywords(row)) {
      neutralCount++;
      batchNonRefundTxs.push({
        id,
        platform: row.platform,
        tradeTime: row.tradeTime,
        month: row.month,
        counterparty: row.counterparty,
        product: row.product,
        tradeType: row.tradeType,
        rawDirection: row.rawDirection,
        status: row.status,
        payMethod: row.payMethod,
        tradeNo: row.tradeNo,
        remark: row.remark,
        amountCents: row.amountCents,
        kind: 'neutral',
        category: '中性资金流转',
        needsConfirm: false,
        classifySource: 'system_neutral',
        neutralReason: isNeutralDirection(row.rawDirection)
          ? '原账单标记不计收支'
          : '命中中性资金流转关键词',
      });
      continue;
    }

    // 5. Genuine Income (收/支 === '收入')
    const classified = classifyRegularTransaction(row, 'income', ruleMap);
    batchNonRefundTxs.push({
      id,
      platform: row.platform,
      tradeTime: row.tradeTime,
      month: row.month,
      counterparty: row.counterparty,
      product: row.product,
      tradeType: row.tradeType,
      rawDirection: row.rawDirection,
      status: row.status,
      payMethod: row.payMethod,
      tradeNo: row.tradeNo,
      remark: row.remark,
      amountCents: row.amountCents,
      kind: 'income',
      ruleDirection: 'income',
      category: classified.category,
      needsConfirm: classified.needsConfirm,
      classifySource: classified.source,
    });
  }

  // Pass 2: Resolve independent refund rows against closed neutral orders & original expense rows.
  const allExpensesPool = [
    ...batchNonRefundTxs.filter((t) => t.kind === 'expense'),
    ...existingTransactions.filter((t) => t.kind === 'expense'),
  ];
  const batchExpensesOnly = batchNonRefundTxs.filter((t) => t.kind === 'expense');

  const refundTxs: BillTransaction[] = [];

  for (const { id, row } of refundCandidates) {
    const refundTs = toTimestamp(row.tradeTime);

    // 2A. Alipay double-"不计收支" protection:
    // If refund row's rawDirection is 不计收支 (or / / empty) and current batch contains a matching
    // same-counterparty, near-time, amount >= refund closed neutral order -> classify as 中性资金流转.
    if (isNeutralDirection(row.rawDirection)) {
      const matchedClosed = closedNeutralOrders
        .filter(
          (o) =>
            o.counterparty === row.counterparty &&
            o.remainingCents >= row.amountCents &&
            Math.abs(refundTs - o.tradeTimeMs) <= DOUBLE_NEUTRAL_WINDOW_MS,
        )
        .sort(
          (a, b) =>
            Math.abs(refundTs - a.tradeTimeMs) - Math.abs(refundTs - b.tradeTimeMs),
        )[0];

      if (matchedClosed) {
        matchedClosed.remainingCents -= row.amountCents;
        doubleNeutralRefundCount++;
        neutralCount++;
        refundTxs.push({
          id,
          platform: row.platform,
          tradeTime: row.tradeTime,
          month: row.month,
          counterparty: row.counterparty,
          product: row.product,
          tradeType: row.tradeType,
          rawDirection: row.rawDirection,
          status: row.status,
          payMethod: row.payMethod,
          tradeNo: row.tradeNo,
          remark: row.remark,
          amountCents: row.amountCents,
          kind: 'neutral',
          category: '中性资金流转',
          needsConfirm: false,
          classifySource: 'system_neutral',
          neutralReason: '支付宝双不计收支退款保护（原单交易关闭未计支出）',
        });
        continue;
      }
    }

    // 2B. Valid expense offset (-amountCents).
    // Priority 1: Match same-counterparty original expense in current batch (prefer closest prior/same-day with amount >= refund).
    const findBestExpenseMatch = (pool: BillTransaction[]): BillTransaction | undefined => {
      const sameCounterparty = pool.filter(
        (exp) =>
          exp.counterparty === row.counterparty &&
          exp.amountCents >= row.amountCents &&
          Math.abs(refundTs - toTimestamp(exp.tradeTime)) <= REFUND_MATCH_WINDOW_MS,
      );
      if (sameCounterparty.length > 0) {
        return sameCounterparty.sort((a, b) => {
          // Prefer exact amount match, then closest timestamp (prior to refund preferred)
          const aExact = a.amountCents === row.amountCents ? 0 : 1;
          const bExact = b.amountCents === row.amountCents ? 0 : 1;
          if (aExact !== bExact) return aExact - bExact;
          return (
            Math.abs(refundTs - toTimestamp(a.tradeTime)) -
            Math.abs(refundTs - toTimestamp(b.tradeTime))
          );
        })[0];
      }
      // Relaxed fallback: any same-counterparty expense in same month
      return pool.find(
        (exp) => exp.counterparty === row.counterparty && exp.month === row.month,
      );
    };

    const matchedBatchExpense = findBestExpenseMatch(batchExpensesOnly);
    const matchedAnyExpense = matchedBatchExpense ?? findBestExpenseMatch(allExpensesPool);

    let targetCategory: Category = '其他日常支出';
    let isCrossMonthRefund = false;
    let matchedExpenseId: string | undefined;

    if (matchedAnyExpense) {
      matchedExpenseId = matchedAnyExpense.id;
      isCrossMonthRefund = matchedAnyExpense.month !== row.month;
      targetCategory = isExpenseCategory(matchedAnyExpense.category)
        ? matchedAnyExpense.category
        : '其他日常支出';
    } else {
      isCrossMonthRefund = true;
      // Fallback: check memory dictionary for `${counterparty}__expense` -> built-in keywords -> 其他日常支出
      const memRule = ruleMap.get(makeRuleKey(row.counterparty, 'expense'));
      if (memRule && isExpenseCategory(memRule.category)) {
        targetCategory = memRule.category;
      } else {
        targetCategory = matchExpenseKeyword(row) ?? '其他日常支出';
      }
    }

    refundOffsetCount++;
    refundTxs.push({
      id,
      platform: row.platform,
      tradeTime: row.tradeTime,
      month: row.month,
      counterparty: row.counterparty,
      product: row.product,
      tradeType: row.tradeType,
      rawDirection: row.rawDirection,
      status: row.status,
      payMethod: row.payMethod,
      tradeNo: row.tradeNo,
      remark: row.remark,
      amountCents: row.amountCents,
      kind: 'refund_offset',
      ruleDirection: 'expense',
      category: targetCategory,
      needsConfirm: false,
      classifySource: 'refund_match',
      matchedExpenseId,
      isCrossMonthRefund,
    });
  }

  const newTransactions = [...batchNonRefundTxs, ...refundTxs].sort((a, b) =>
    b.tradeTime.localeCompare(a.tradeTime),
  );

  const combinedForPending = [...existingTransactions, ...newTransactions];
  const pendingGroups = buildTriageGroups(combinedForPending);

  return {
    newTransactions,
    summary: {
      fileCount: meta.fileCount,
      totalRows: rawRows.length,
      addedCount: newTransactions.length,
      duplicateCount,
      ignoredCount,
      refundOffsetCount,
      doubleNeutralRefundCount,
      neutralCount,
      pendingGroupCount: pendingGroups.length,
      warnings: meta.warnings ?? [],
    },
  };
}

function classifyRegularTransaction(
  row: RawBillRow,
  direction: FlowDirection,
  ruleMap: Map<string, MerchantRule>,
): {
  category: Category;
  needsConfirm: boolean;
  source: BillTransaction['classifySource'];
} {
  // Tier 1: Local memory dictionary (`${counterparty}__${direction}`)
  const ruleKey = makeRuleKey(row.counterparty, direction);
  const memRule = ruleMap.get(ruleKey);
  if (memRule) {
    return {
      category: memRule.category,
      needsConfirm: false,
      source: 'memory',
    };
  }

  // Personal WeChat/Alipay transfer interception (cannot guess PT tuition vs partner transfer by nickname alone)
  if (isPersonalTransfer(row)) {
    return {
      category: direction === 'income' ? '其他业务收入' : '其他日常支出',
      needsConfirm: true,
      source: 'pending',
    };
  }

  // Tier 2: Built-in high-frequency keywords (direction-aware)
  if (direction === 'income') {
    const kwCat = matchIncomeKeyword(row);
    if (kwCat) {
      return {
        category: kwCat,
        needsConfirm: false,
        source: 'keyword',
      };
    }
    // Unmatched income always enters triage queue
    return {
      category: '其他业务收入',
      needsConfirm: true,
      source: 'pending',
    };
  }

  // Expense direction Tier 2
  const kwExpense = matchExpenseKeyword(row);
  if (kwExpense) {
    return {
      category: kwExpense,
      needsConfirm: false,
      source: 'keyword',
    };
  }

  // Tier 3: Large stranger merchant >= 50.00 元 -> triage; < 50.00 元 -> auto 其他日常支出
  if (row.amountCents >= SMALL_EXPENSE_THRESHOLD_CENTS) {
    return {
      category: '其他日常支出',
      needsConfirm: true,
      source: 'pending',
    };
  }

  return {
    category: '其他日常支出',
    needsConfirm: false,
    source: 'default_small',
  };
}

/**
 * Group ALL unconfirmed transactions across ALL months by `${counterparty}__${direction}`.
 */
export function buildTriageGroups(transactions: BillTransaction[]): TriageGroup[] {
  const map = new Map<string, BillTransaction[]>();

  for (const tx of transactions) {
    if (!tx.needsConfirm || !tx.ruleDirection) continue;
    const key = makeRuleKey(tx.counterparty, tx.ruleDirection);
    const list = map.get(key) ?? [];
    list.push(tx);
    map.set(key, list);
  }

  const groups: TriageGroup[] = [];
  for (const [key, list] of map.entries()) {
    const sorted = [...list].sort((a, b) => b.tradeTime.localeCompare(a.tradeTime));
    const first = sorted[0];
    const monthsSet = new Set(sorted.map((t) => t.month));
    const platformsSet = new Set<Platform>(sorted.map((t) => t.platform));
    const totalCents = sorted.reduce((sum, t) => sum + t.amountCents, 0);

    groups.push({
      key,
      counterparty: first.counterparty,
      direction: first.ruleDirection!,
      months: Array.from(monthsSet).sort((a, b) => b.localeCompare(a)),
      platforms: Array.from(platformsSet),
      txIds: sorted.map((t) => t.id),
      count: sorted.length,
      totalCents,
      recentItems: sorted.slice(0, 2),
    });
  }

  // Sort by highest total amount descending so big-ticket items are triaged first
  return groups.sort((a, b) => b.totalCents - a.totalCents);
}

/**
 * Apply a triage decision to all matching unconfirmed transactions and keep linked refund offsets synced.
 */
export function applyTriageDecision(
  transactions: BillTransaction[],
  groupKey: string,
  category: Category,
): BillTransaction[] {
  const affectedExpenseIds = new Set<string>();

  const step1 = transactions.map((tx) => {
    if (!tx.needsConfirm || !tx.ruleDirection) return tx;
    if (makeRuleKey(tx.counterparty, tx.ruleDirection) !== groupKey) return tx;
    if (tx.kind === 'expense') affectedExpenseIds.add(tx.id);
    return {
      ...tx,
      category,
      needsConfirm: false,
      classifySource: 'manual' as const,
    };
  });

  if (affectedExpenseIds.size === 0 || !isExpenseCategory(category)) {
    return step1;
  }

  return step1.map((tx) => {
    if (tx.kind === 'refund_offset' && tx.matchedExpenseId && affectedExpenseIds.has(tx.matchedExpenseId)) {
      return {
        ...tx,
        category,
      };
    }
    return tx;
  });
}

export function updateSingleTransactionCategory(
  transactions: BillTransaction[],
  txId: string,
  newCategory: Category,
): BillTransaction[] {
  const target = transactions.find((t) => t.id === txId);
  if (!target) return transactions;

  return transactions.map((tx) => {
    if (tx.id === txId) {
      return {
        ...tx,
        category: newCategory,
        needsConfirm: false,
        classifySource: 'manual' as const,
      };
    }
    // Keep linked refund offset synced when original expense's category changes to another expense category
    if (
      target.kind === 'expense' &&
      tx.kind === 'refund_offset' &&
      tx.matchedExpenseId === txId &&
      tx.classifySource !== 'manual' &&
      isExpenseCategory(newCategory)
    ) {
      return {
        ...tx,
        category: newCategory,
      };
    }
    return tx;
  });
}

export function getAvailableMonths(transactions: BillTransaction[]): string[] {
  const set = new Set<string>();
  for (const tx of transactions) {
    if (/^\d{4}-\d{2}$/.test(tx.month)) {
      set.add(tx.month);
    }
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

/**
 * Compute all monthly (or ALL-time) financial metrics strictly in integer cents.
 */
export function computeMonthlyStats(
  transactions: BillTransaction[],
  selectedMonth: string,
): MonthlyStats {
  const scoped =
    selectedMonth === 'ALL'
      ? transactions
      : transactions.filter((tx) => tx.month === selectedMonth);

  const sortedScoped = [...scoped].sort((a, b) => b.tradeTime.localeCompare(a.tradeTime));

  let totalIncomeCents = 0;
  let grossExpenseCents = 0;
  let totalRefundOffsetCents = 0;
  let workIncomeCents = 0;
  let workExpenseCents = 0;
  let personalExpenseCents = 0;
  let partnerInCents = 0;
  let partnerOutCents = 0;
  let neutralTotalCents = 0;
  let pendingCount = 0;

  const incomeMap = new Map<Category, CategorySummaryItem>();
  const expenseMap = new Map<Category, CategorySummaryItem>();
  const refundTransactions: BillTransaction[] = [];
  const partnerTransactions: BillTransaction[] = [];
  const neutralTransactions: BillTransaction[] = [];

  const ensureSummary = (
    map: Map<Category, CategorySummaryItem>,
    cat: Category,
  ): CategorySummaryItem => {
    let item = map.get(cat);
    if (!item) {
      item = {
        category: cat,
        group: CATEGORY_GROUP_MAP[cat],
        netCents: 0,
        count: 0,
        transactions: [],
      };
      map.set(cat, item);
    }
    return item;
  };

  for (const tx of sortedScoped) {
    if (tx.needsConfirm) pendingCount++;

    // Special categories are NEVER counted into net income or net consumption!
    if (tx.category === '伴侣与家人内部往来') {
      partnerTransactions.push(tx);
      if (tx.kind === 'income') partnerInCents += tx.amountCents;
      else if (tx.kind === 'expense') partnerOutCents += tx.amountCents;
      continue;
    }

    if (tx.kind === 'neutral' || tx.category === '中性资金流转') {
      neutralTransactions.push(tx);
      neutralTotalCents += tx.amountCents;
      continue;
    }

    if (tx.kind === 'refund_offset') {
      refundTransactions.push(tx);
      if (!isSpecialCategory(tx.category)) {
        totalRefundOffsetCents += tx.amountCents;
        const group = CATEGORY_GROUP_MAP[tx.category];
        if (group === 'work_expense') {
          workExpenseCents -= tx.amountCents;
        } else if (group === 'personal_expense') {
          personalExpenseCents -= tx.amountCents;
        }
        const entry = ensureSummary(expenseMap, tx.category);
        entry.netCents -= tx.amountCents;
        entry.count += 1;
        entry.transactions.push(tx);
      }
      continue;
    }

    if (tx.kind === 'income') {
      totalIncomeCents += tx.amountCents;
      if (CATEGORY_GROUP_MAP[tx.category] === 'work_income') {
        workIncomeCents += tx.amountCents;
      }
      const entry = ensureSummary(incomeMap, tx.category);
      entry.netCents += tx.amountCents;
      entry.count += 1;
      entry.transactions.push(tx);
      continue;
    }

    if (tx.kind === 'expense') {
      grossExpenseCents += tx.amountCents;
      const group = CATEGORY_GROUP_MAP[tx.category];
      if (group === 'work_expense') {
        workExpenseCents += tx.amountCents;
      } else if (group === 'personal_expense') {
        personalExpenseCents += tx.amountCents;
      }
      const entry = ensureSummary(expenseMap, tx.category);
      entry.netCents += tx.amountCents;
      entry.count += 1;
      entry.transactions.push(tx);
    }
  }

  const totalExpenseCents = grossExpenseCents - totalRefundOffsetCents;
  const netBalanceCents = totalIncomeCents - totalExpenseCents;
  const workNetCents = workIncomeCents - workExpenseCents;

  const incomeBreakdown = Array.from(incomeMap.values()).sort(
    (a, b) => b.netCents - a.netCents,
  );
  const expenseBreakdown = Array.from(expenseMap.values()).sort(
    (a, b) => b.netCents - a.netCents,
  );

  return {
    month: selectedMonth,
    totalIncomeCents,
    grossExpenseCents,
    totalRefundOffsetCents,
    totalExpenseCents,
    netBalanceCents,
    workIncomeCents,
    workExpenseCents,
    workNetCents,
    personalExpenseCents,
    partnerInCents,
    partnerOutCents,
    neutralTotalCents,
    incomeBreakdown,
    expenseBreakdown,
    refundTransactions,
    partnerTransactions,
    neutralTransactions,
    pendingCount,
  };
}

function escapeCsvField(val: string): string {
  if (/[",\r\n]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export function buildMonthlySummaryCsv(
  stats: MonthlyStats,
  transactions: BillTransaction[],
): string {
  const scoped =
    stats.month === 'ALL'
      ? transactions
      : transactions.filter((t) => t.month === stats.month);

  const lines: string[] = [];
  const pushRow = (cols: string[]) => lines.push(cols.map(escapeCsvField).join(','));

  const periodLabel = stats.month === 'ALL' ? '全部月份汇总' : stats.month;
  pushRow(['月度账单分类汇总报表', periodLabel]);
  pushRow(['指标名称', '金额(元)']);
  pushRow(['总有效收入', formatCents(stats.totalIncomeCents)]);
  pushRow(['总有效支出（已扣减退款）', formatCents(stats.totalExpenseCents)]);
  pushRow(['其中退款冲抵总额', formatCents(stats.totalRefundOffsetCents)]);
  pushRow(['月度净结余', formatCents(stats.netBalanceCents)]);
  pushRow(['工作业务净收益', formatCents(stats.workNetCents)]);
  pushRow(['个人生活总开销', formatCents(stats.personalExpenseCents)]);
  pushRow([]);

  pushRow(['分类大类', '分类名称', '净金额(元)', '笔数']);
  for (const item of stats.incomeBreakdown) {
    pushRow([
      GROUP_LABELS[item.group],
      item.category,
      formatCents(item.netCents),
      String(item.count),
    ]);
  }
  for (const item of stats.expenseBreakdown) {
    pushRow([
      GROUP_LABELS[item.group],
      item.category,
      formatCents(item.netCents),
      String(item.count),
    ]);
  }
  pushRow([]);

  pushRow(['交易时间', '平台', '交易对方', '商品说明', '流水性质', '归属分类', '金额(元)', '状态', '交易单号']);
  const sorted = [...scoped].sort((a, b) => b.tradeTime.localeCompare(a.tradeTime));
  for (const tx of sorted) {
    const kindLabel =
      tx.kind === 'income'
        ? '收入'
        : tx.kind === 'expense'
          ? '支出'
          : tx.kind === 'refund_offset'
            ? '退款冲抵'
            : '中性流转';
    const signedAmt =
      tx.kind === 'refund_offset' ? -tx.amountCents : tx.amountCents;
    pushRow([
      tx.tradeTime,
      tx.platform === 'wechat' ? '微信' : '支付宝',
      tx.counterparty,
      tx.product || tx.tradeType,
      kindLabel,
      tx.category,
      formatCents(signedAmt),
      tx.status,
      tx.tradeNo,
    ]);
  }

  return `\uFEFF${lines.join('\r\n')}`;
}

export function getTriageCategorySections(direction: FlowDirection): Array<{
  title: string;
  categories: readonly Category[];
  tone: 'income' | 'work' | 'personal' | 'special';
}> {
  if (direction === 'income') {
    return [
      {
        title: '工作 / 业务收入',
        categories: WORK_INCOME_CATEGORIES,
        tone: 'income',
      },
      {
        title: '特殊流转（不计入净收支）',
        categories: ['伴侣与家人内部往来', '中性资金流转'] as const,
        tone: 'special',
      },
    ];
  }

  return [
    {
      title: '工作 / 业务支出',
      categories: WORK_EXPENSE_CATEGORIES,
      tone: 'work',
    },
    {
      title: '个人生活支出',
      categories: PERSONAL_EXPENSE_CATEGORIES,
      tone: 'personal',
    },
    {
      title: '特殊流转（不计入净收支）',
      categories: ['伴侣与家人内部往来', '中性资金流转'] as const,
      tone: 'special',
    },
  ];
}
