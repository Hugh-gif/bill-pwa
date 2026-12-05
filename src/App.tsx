import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BookMarked,
  Layers,
  ShieldCheck,
  Undo2,
  Upload,
} from 'lucide-react';
import { parseBillFileBytes, parseBrowserFiles } from './billParser';
import {
  applyTriageDecision,
  buildMonthlySummaryCsv,
  buildTriageGroups,
  computeMonthlyStats,
  getAvailableMonths,
  processBillBatch,
  updateSingleTransactionCategory,
} from './classifier';
import { getMockBillFiles } from './mockData';
import {
  clearAllLocalData,
  deleteRuleByKey,
  loadAllLocalData,
  mergeBackupIntoLocalDb,
  parseBackupJson,
  putRule,
  putTransactions,
  replaceAllTransactions,
  serializeBackupJson,
  triggerTextDownload,
} from './storage';
import {
  makeRuleKey,
  type BillTransaction,
  type Category,
  type MerchantRule,
  type ParseSummary,
  type RawBillRow,
  type TriageGroup,
} from './types';
import { DictBackupView, ImportView, ReportView, TriageView } from './views';

type TabKey = 'import' | 'triage' | 'report' | 'dict';

interface UndoSnapshot {
  label: string;
  prevTransactions: BillTransaction[];
  addedRuleKey?: string;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('import');
  const [transactions, setTransactions] = useState<BillTransaction[]>([]);
  const [rules, setRules] = useState<MerchantRule[]>([]);
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [isLoadingDb, setIsLoadingDb] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastSummary, setLastSummary] = useState<ParseSummary | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [undoSnapshot, setUndoSnapshot] = useState<UndoSnapshot | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  // Initial hydration from IndexedDB
  useEffect(() => {
    let active = true;
    loadAllLocalData()
      .then(({ transactions: txs, rules: savedRules }) => {
        if (!active) return;
        setTransactions(txs);
        setRules(savedRules);
        const months = getAvailableMonths(txs);
        if (months.length > 0) {
          setSelectedMonth(months[0]);
        }
      })
      .catch(() => {
        // Gracefully handle restricted private browsing without blocking UI
      })
      .finally(() => {
        if (active) setIsLoadingDb(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const availableMonths = useMemo(
    () => getAvailableMonths(transactions),
    [transactions],
  );

  // Ensure selectedMonth always points to the latest valid month (or ALL)
  const effectiveMonth = useMemo(() => {
    if (selectedMonth === 'ALL') return 'ALL';
    if (availableMonths.includes(selectedMonth)) return selectedMonth;
    return availableMonths[0] ?? 'ALL';
  }, [availableMonths, selectedMonth]);

  const triageGroups = useMemo(
    () => buildTriageGroups(transactions),
    [transactions],
  );

  const monthlyStats = useMemo(
    () => computeMonthlyStats(transactions, effectiveMonth),
    [transactions, effectiveMonth],
  );

  const commitBatch = useCallback(
    async (
      rawRows: RawBillRow[],
      fileCount: number,
      skippedInvalidRows: number,
    ) => {
      const { newTransactions, summary } = processBillBatch(
        rawRows,
        transactions,
        rules,
        { fileCount, skippedInvalidRows },
      );

      if (newTransactions.length > 0) {
        await putTransactions(newTransactions);
        const merged = [...newTransactions, ...transactions].sort((a, b) =>
          b.tradeTime.localeCompare(a.tradeTime),
        );
        setTransactions(merged);
        const months = getAvailableMonths(merged);
        if (months.length > 0) {
          setSelectedMonth(months[0]);
        }
      }

      setLastSummary(summary);
      setUndoSnapshot(null);
      showToast(
        summary.addedCount > 0
          ? `已成功导入 ${summary.addedCount} 笔账单`
          : `解析完成，${summary.duplicateCount} 笔重复记录已自动去重`,
      );
    },
    [rules, showToast, transactions],
  );

  const handleImportFiles = useCallback(
    async (files: File[], password: string) => {
      setIsBusy(true);
      setErrorMsg(null);
      setProgressText('正在读取并解压本地文件...');
      try {
        const parsedTables = await parseBrowserFiles(files, password);
        setProgressText('正在清洗字段、配对退款并自动归类...');
        const rawRows = parsedTables.flatMap((t) => t.rows);
        const skippedInvalid = parsedTables.reduce(
          (sum, t) => sum + t.skippedInvalidRows,
          0,
        );
        await commitBatch(rawRows, parsedTables.length, skippedInvalid);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMsg(msg);
      } finally {
        setIsBusy(false);
        setProgressText('');
      }
    },
    [commitBatch],
  );

  const handleLoadMockData = useCallback(async () => {
    setIsBusy(true);
    setErrorMsg(null);
    setProgressText('正在解析模拟微信 & 支付宝账单...');
    try {
      const mockFiles = getMockBillFiles();
      const rawRows: RawBillRow[] = [];
      let skippedInvalid = 0;
      for (const mf of mockFiles) {
        const parsed = await parseBillFileBytes(mf.fileName, mf.bytes);
        for (const table of parsed) {
          rawRows.push(...table.rows);
          skippedInvalid += table.skippedInvalidRows;
        }
      }
      await commitBatch(rawRows, mockFiles.length, skippedInvalid);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
    } finally {
      setIsBusy(false);
      setProgressText('');
    }
  }, [commitBatch]);

  const handleClassifyGroup = useCallback(
    async (group: TriageGroup, category: Category, remember: boolean) => {
      const prevTransactions = transactions;
      const updated = applyTriageDecision(transactions, group.key, category);
      setTransactions(updated);
      await replaceAllTransactions(updated);

      let addedRuleKey: string | undefined;
      if (remember) {
        const newRule: MerchantRule = {
          key: makeRuleKey(group.counterparty, group.direction),
          counterparty: group.counterparty,
          direction: group.direction,
          category,
          updatedAt: Date.now(),
        };
        addedRuleKey = newRule.key;
        await putRule(newRule);
        setRules((prev) => [
          newRule,
          ...prev.filter((r) => r.key !== newRule.key),
        ]);
      }

      setUndoSnapshot({
        label: `已归类「${group.counterparty}」→ ${category}`,
        prevTransactions,
        addedRuleKey,
      });
    },
    [transactions],
  );

  const handleUndoTriage = useCallback(async () => {
    if (!undoSnapshot) return;
    setTransactions(undoSnapshot.prevTransactions);
    await replaceAllTransactions(undoSnapshot.prevTransactions);
    if (undoSnapshot.addedRuleKey) {
      await deleteRuleByKey(undoSnapshot.addedRuleKey);
      setRules((prev) => prev.filter((r) => r.key !== undoSnapshot.addedRuleKey));
    }
    setUndoSnapshot(null);
    showToast('已撤销刚才的归类操作');
  }, [showToast, undoSnapshot]);

  const handleChangeTxCategory = useCallback(
    async (txId: string, newCat: Category) => {
      const updated = updateSingleTransactionCategory(transactions, txId, newCat);
      setTransactions(updated);
      await replaceAllTransactions(updated);
      showToast(`已调整该笔流水分类为「${newCat}」`);
    },
    [showToast, transactions],
  );

  const handleExportCsv = useCallback(() => {
    const csv = buildMonthlySummaryCsv(monthlyStats, transactions);
    const suffix = effectiveMonth === 'ALL' ? 'all' : effectiveMonth;
    triggerTextDownload(
      csv,
      `bill-summary-${suffix}.csv`,
      'text/csv;charset=utf-8',
    );
    showToast('已导出分类汇总 CSV 文件');
  }, [effectiveMonth, monthlyStats, showToast, transactions]);

  const handleDeleteRule = useCallback(
    async (key: string) => {
      await deleteRuleByKey(key);
      setRules((prev) => prev.filter((r) => r.key !== key));
      showToast('已删除该条记忆规则');
    },
    [showToast],
  );

  const handleExportBackup = useCallback(() => {
    const json = serializeBackupJson(transactions, rules);
    const today = new Date().toISOString().slice(0, 10);
    triggerTextDownload(
      json,
      `bill-pwa-backup-${today}.json`,
      'application/json;charset=utf-8',
    );
    showToast('已导出本地规则与历史账单备份 (.json)');
  }, [rules, showToast, transactions]);

  const handleImportBackup = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const payload = parseBackupJson(text);
        await mergeBackupIntoLocalDb(payload);
        const reloaded = await loadAllLocalData();
        setTransactions(reloaded.transactions);
        setRules(reloaded.rules);
        const months = getAvailableMonths(reloaded.transactions);
        if (months.length > 0) setSelectedMonth(months[0]);
        showToast(
          `备份恢复成功：合并 ${payload.rules.length} 条规则与 ${payload.transactions.length} 笔账单`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`导入备份失败：${msg}`);
      }
    },
    [showToast],
  );

  const handleClearAll = useCallback(async () => {
    await clearAllLocalData();
    setTransactions([]);
    setRules([]);
    setLastSummary(null);
    setUndoSnapshot(null);
    setSelectedMonth('ALL');
    showToast('已清空本机所有账单与词典数据');
  }, [showToast]);

  const tabTitles: Record<TabKey, string> = {
    import: '本地账单归类助手',
    triage: '待归类队列',
    report: '月度收支报表',
    dict: '记忆词典与备份',
  };

  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-[480px] flex-col bg-[#f6f7f9] shadow-xl">
      {/* Sticky top app header */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200/80 bg-white/90 px-4 py-3 backdrop-blur-md">
        <div>
          <h1 className="text-[17px] font-bold tracking-tight text-slate-900">
            {tabTitles[activeTab]}
          </h1>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-[#0d6e5b] ring-1 ring-emerald-200/70">
          <ShieldCheck className="h-3.5 w-3.5" />
          离线零上传
        </span>
      </header>

      {/* Main scrollable content area */}
      <main className="flex-1 px-4 pt-4 pb-24">
        {isLoadingDb ? (
          <div className="py-20 text-center text-xs text-slate-400">
            正在读取本机 IndexedDB 账单数据...
          </div>
        ) : activeTab === 'import' ? (
          <ImportView
            isBusy={isBusy}
            progressText={progressText}
            errorMsg={errorMsg}
            lastSummary={lastSummary}
            totalTxCount={transactions.length}
            onImportFiles={handleImportFiles}
            onLoadMockData={handleLoadMockData}
            onNavigate={(tab) => setActiveTab(tab)}
          />
        ) : activeTab === 'triage' ? (
          <TriageView
            groups={triageGroups}
            onClassifyGroup={handleClassifyGroup}
            onNavigate={(tab) => setActiveTab(tab)}
          />
        ) : activeTab === 'report' ? (
          <ReportView
            months={availableMonths}
            selectedMonth={effectiveMonth}
            stats={monthlyStats}
            onSelectMonth={setSelectedMonth}
            onChangeTxCategory={handleChangeTxCategory}
            onExportCsv={handleExportCsv}
            onNavigate={(tab) => setActiveTab(tab)}
          />
        ) : (
          <DictBackupView
            rules={rules}
            txCount={transactions.length}
            onDeleteRule={handleDeleteRule}
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
            onClearAll={handleClearAll}
          />
        )}
      </main>

      {/* Floating Undo Snackbar (Triage tab) or Toast */}
      {activeTab === 'triage' && undoSnapshot && (
        <div className="fixed right-0 bottom-20 left-0 z-40 mx-auto max-w-[448px] px-4">
          <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-900 px-3.5 py-2.5 text-xs text-white shadow-lg">
            <span className="truncate">{undoSnapshot.label}</span>
            <button
              type="button"
              onClick={handleUndoTriage}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1 font-semibold text-emerald-300 hover:bg-white/25"
            >
              <Undo2 className="h-3.5 w-3.5" />
              撤销
            </button>
          </div>
        </div>
      )}

      {toast && !(activeTab === 'triage' && undoSnapshot) && (
        <div className="pointer-events-none fixed right-0 bottom-20 left-0 z-40 mx-auto max-w-[448px] px-4">
          <div className="rounded-xl bg-slate-900/95 px-4 py-2.5 text-center text-xs font-medium text-white shadow-lg">
            {toast}
          </div>
        </div>
      )}

      {/* Fixed Bottom 4-Tab Mobile Navigation */}
      <nav
        aria-label="主导航"
        className="safe-pb fixed right-0 bottom-0 left-0 z-30 mx-auto max-w-[480px] border-t border-slate-200/90 bg-white/95 backdrop-blur-md"
      >
        <div className="grid h-16 grid-cols-4">
          <NavTab
            active={activeTab === 'import'}
            label="导入"
            icon={<Upload className="h-5 w-5" />}
            onClick={() => setActiveTab('import')}
          />
          <NavTab
            active={activeTab === 'triage'}
            label="待归类"
            badge={triageGroups.length}
            icon={<Layers className="h-5 w-5" />}
            onClick={() => setActiveTab('triage')}
          />
          <NavTab
            active={activeTab === 'report'}
            label="月度报表"
            icon={<BarChart3 className="h-5 w-5" />}
            onClick={() => setActiveTab('report')}
          />
          <NavTab
            active={activeTab === 'dict'}
            label="词典备份"
            icon={<BookMarked className="h-5 w-5" />}
            onClick={() => setActiveTab('dict')}
          />
        </div>
      </nav>
    </div>
  );
}

function NavTab({
  active,
  label,
  badge,
  icon,
  onClick,
}: {
  active: boolean;
  label: string;
  badge?: number;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
        active ? 'text-[#0d6e5b]' : 'text-slate-400 hover:text-slate-600'
      }`}
    >
      <span className="relative">
        {icon}
        {badge !== undefined && badge > 0 && (
          <span className="absolute -top-1.5 -right-2.5 flex min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1 py-0.5 text-[10px] leading-none font-bold text-white tabular-nums">
            {badge > 99 ? '99+' : badge}
          </span>
        )}
      </span>
      <span>{label}</span>
    </button>
  );
}
