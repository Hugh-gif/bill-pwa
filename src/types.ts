export type Platform = 'wechat' | 'alipay';

export type FlowDirection = 'income' | 'expense';

export type TxKind = 'income' | 'expense' | 'refund_offset' | 'neutral';

export type CategoryGroup =
  | 'work_income'
  | 'work_expense'
  | 'personal_expense'
  | 'special';

export type WorkIncomeCategory =
  | '私教课时收入'
  | '商单与内容收益'
  | '其他业务收入';

export type WorkExpenseCategory =
  | '拍摄与数码器材'
  | '软件与工具订阅'
  | '业务样品与交通';

export type PersonalExpenseCategory =
  | '餐饮外卖与饮品'
  | '宠物开销'
  | '运动与补剂'
  | '日常交通出行'
  | '居家日用与采购'
  | '其他日常支出';

export type SpecialCategory = '伴侣与家人内部往来' | '中性资金流转';

export type ExpenseCategory = WorkExpenseCategory | PersonalExpenseCategory;

export type Category =
  | WorkIncomeCategory
  | WorkExpenseCategory
  | PersonalExpenseCategory
  | SpecialCategory;

export const WORK_INCOME_CATEGORIES: readonly WorkIncomeCategory[] = [
  '私教课时收入',
  '商单与内容收益',
  '其他业务收入',
] as const;

export const WORK_EXPENSE_CATEGORIES: readonly WorkExpenseCategory[] = [
  '拍摄与数码器材',
  '软件与工具订阅',
  '业务样品与交通',
] as const;

export const PERSONAL_EXPENSE_CATEGORIES: readonly PersonalExpenseCategory[] = [
  '餐饮外卖与饮品',
  '宠物开销',
  '运动与补剂',
  '日常交通出行',
  '居家日用与采购',
  '其他日常支出',
] as const;

export const SPECIAL_CATEGORIES: readonly SpecialCategory[] = [
  '伴侣与家人内部往来',
  '中性资金流转',
] as const;

export const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = [
  ...WORK_EXPENSE_CATEGORIES,
  ...PERSONAL_EXPENSE_CATEGORIES,
] as const;

export const ALL_CATEGORIES: readonly Category[] = [
  ...WORK_INCOME_CATEGORIES,
  ...WORK_EXPENSE_CATEGORIES,
  ...PERSONAL_EXPENSE_CATEGORIES,
  ...SPECIAL_CATEGORIES,
] as const;

export const CATEGORY_GROUP_MAP: Record<Category, CategoryGroup> = {
  私教课时收入: 'work_income',
  商单与内容收益: 'work_income',
  其他业务收入: 'work_income',
  拍摄与数码器材: 'work_expense',
  软件与工具订阅: 'work_expense',
  业务样品与交通: 'work_expense',
  餐饮外卖与饮品: 'personal_expense',
  宠物开销: 'personal_expense',
  运动与补剂: 'personal_expense',
  日常交通出行: 'personal_expense',
  居家日用与采购: 'personal_expense',
  其他日常支出: 'personal_expense',
  伴侣与家人内部往来: 'special',
  中性资金流转: 'special',
};

export const GROUP_LABELS: Record<CategoryGroup, string> = {
  work_income: '工作/业务收入',
  work_expense: '工作/业务支出',
  personal_expense: '个人生活支出',
  special: '特殊流转（不计入净收支）',
};

export type ClassifySource =
  | 'memory'
  | 'keyword'
  | 'default_small'
  | 'pending'
  | 'manual'
  | 'refund_match'
  | 'system_neutral';

export interface RawBillRow {
  platform: Platform;
  tradeTime: string; // YYYY-MM-DD HH:mm:ss
  month: string; // YYYY-MM
  counterparty: string;
  product: string;
  tradeType: string;
  rawDirection: string;
  status: string;
  payMethod: string;
  tradeNo: string;
  merchantNo: string;
  remark: string;
  amountCents: number; // positive integer cents
}

export interface BillTransaction {
  id: string;
  platform: Platform;
  tradeTime: string;
  month: string;
  counterparty: string;
  product: string;
  tradeType: string;
  rawDirection: string;
  status: string;
  payMethod: string;
  tradeNo: string;
  remark: string;
  amountCents: number; // positive integer cents
  kind: TxKind;
  ruleDirection?: FlowDirection;
  category: Category;
  needsConfirm: boolean;
  classifySource: ClassifySource;
  matchedExpenseId?: string;
  isCrossMonthRefund?: boolean;
  neutralReason?: string;
}

export interface MerchantRule {
  key: string; // `${counterparty}__${direction}`
  counterparty: string;
  direction: FlowDirection;
  category: Category;
  updatedAt: number;
}

export interface ParseSummary {
  fileCount: number;
  totalRows: number;
  addedCount: number;
  duplicateCount: number;
  ignoredCount: number;
  refundOffsetCount: number;
  doubleNeutralRefundCount: number;
  neutralCount: number;
  pendingGroupCount: number;
  warnings: string[];
}

export interface TriageGroup {
  key: string; // `${counterparty}__${direction}`
  counterparty: string;
  direction: FlowDirection;
  months: string[];
  platforms: Platform[];
  txIds: string[];
  count: number;
  totalCents: number;
  recentItems: BillTransaction[];
}

export interface CategorySummaryItem {
  category: Category;
  group: CategoryGroup;
  netCents: number;
  count: number;
  transactions: BillTransaction[];
}

export interface MonthlyStats {
  month: string; // 'ALL' or 'YYYY-MM'
  totalIncomeCents: number;
  grossExpenseCents: number;
  totalRefundOffsetCents: number;
  totalExpenseCents: number;
  netBalanceCents: number;
  workIncomeCents: number;
  workExpenseCents: number;
  workNetCents: number;
  personalExpenseCents: number;
  partnerInCents: number;
  partnerOutCents: number;
  neutralTotalCents: number;
  incomeBreakdown: CategorySummaryItem[];
  expenseBreakdown: CategorySummaryItem[];
  refundTransactions: BillTransaction[];
  partnerTransactions: BillTransaction[];
  neutralTransactions: BillTransaction[];
  pendingCount: number;
}

export interface BackupPayload {
  version: 1;
  exportedAt: string;
  rules: MerchantRule[];
  transactions: BillTransaction[];
}

export function makeRuleKey(counterparty: string, direction: FlowDirection): string {
  return `${counterparty.trim()}__${direction}`;
}

export function formatCents(
  cents: number,
  options?: { showSign?: boolean; withSymbol?: boolean },
): string {
  const rounded = Math.round(cents);
  const isNeg = rounded < 0;
  const abs = Math.abs(rounded);
  const yuan = Math.floor(abs / 100);
  const fen = abs % 100;
  const numStr = `${yuan.toLocaleString('zh-CN')}.${String(fen).padStart(2, '0')}`;
  const sym = options?.withSymbol ? '¥' : '';
  if (isNeg) return `-${sym}${numStr}`;
  if (options?.showSign && rounded > 0) return `+${sym}${numStr}`;
  return `${sym}${numStr}`;
}

export function isSpecialCategory(cat: Category): cat is SpecialCategory {
  return CATEGORY_GROUP_MAP[cat] === 'special';
}
