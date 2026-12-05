import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileUp,
  FolderArchive,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { getTriageCategorySections } from './classifier';
import {
  ALL_CATEGORIES,
  CATEGORY_GROUP_MAP,
  EXPENSE_CATEGORIES,
  formatCents,
  type BillTransaction,
  type Category,
  type MerchantRule,
  type MonthlyStats,
  type ParseSummary,
  type TriageGroup,
} from './types';

function PlatformBadge({ platform }: { platform: 'wechat' | 'alipay' }) {
  return platform === 'wechat' ? (
    <span className="inline-flex items-center rounded-md bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-200/70">
      微信
    </span>
  ) : (
    <span className="inline-flex items-center rounded-md bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-700 ring-1 ring-sky-200/70">
      支付宝
    </span>
  );
}

/* ============================================================================
 * 1. IMPORT VIEW
 * ========================================================================== */
interface ImportViewProps {
  isBusy: boolean;
  progressText: string;
  errorMsg: string | null;
  lastSummary: ParseSummary | null;
  totalTxCount: number;
  onImportFiles: (files: File[], password: string) => Promise<void>;
  onLoadMockData: () => Promise<void>;
  onNavigate: (tab: 'triage' | 'report') => void;
}

export function ImportView({
  isBusy,
  progressText,
  errorMsg,
  lastSummary,
  totalTxCount,
  onImportFiles,
  onLoadMockData,
  onNavigate,
}: ImportViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const addFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList);
    setSelectedFiles((prev) => {
      const existing = new Set(prev.map((f) => `${f.name}_${f.size}`));
      const merged = [...prev];
      for (const f of incoming) {
        if (!existing.has(`${f.name}_${f.size}`)) {
          merged.push(f);
        }
      }
      return merged;
    });
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    addFiles(e.dataTransfer.files);
  };

  const handleRunImport = async () => {
    if (selectedFiles.length === 0 || isBusy) return;
    await onImportFiles(selectedFiles, password);
    setSelectedFiles([]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Privacy assurance strip */}
      <div className="flex items-start gap-2.5 rounded-2xl bg-[#eaf5f2] px-3.5 py-3 text-xs leading-relaxed text-[#0a5949] ring-1 ring-[#0d6e5b]/15">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0d6e5b]" />
        <div>
          <span className="font-semibold">纯本地离线运行 · 账单零上传。</span>
          解压密码、CSV/Excel 明细与归类规则全部仅保存在本机浏览器 IndexedDB 中，断网飞行模式亦可正常对账。
        </div>
      </div>

      {/* File picker card */}
      <section className="rounded-2xl bg-white p-4 shadow-xs ring-1 ring-slate-200/80">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-slate-900">导入微信 / 支付宝账单</h2>
          <span className="text-xs text-slate-500">支持同时多选合并</span>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
          }}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-7 text-center transition-colors ${
            isDragging
              ? 'border-[#0d6e5b] bg-[#eaf5f2]/60'
              : 'border-slate-200 bg-slate-50/70 hover:border-[#0d6e5b]/50 hover:bg-slate-50'
          }`}
        >
          <div className="mb-2.5 flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#0d6e5b] shadow-xs ring-1 ring-slate-200/70">
            <FileUp className="h-5 w-5" />
          </div>
          <p className="text-sm font-medium text-slate-800">点击选择账单文件，或拖拽至此</p>
          <p className="mt-1 text-xs text-slate-500">
            支持邮箱加密 <code className="rounded bg-slate-200/70 px-1 py-0.5 text-[11px]">.zip</code>、新版微信{' '}
            <code className="rounded bg-slate-200/70 px-1 py-0.5 text-[11px]">.xlsx</code>、支付宝/微信{' '}
            <code className="rounded bg-slate-200/70 px-1 py-0.5 text-[11px]">.csv</code>
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,.csv,.xlsx"
            multiple
            className="hidden"
            onChange={(e: ChangeEvent<HTMLInputElement>) => addFiles(e.target.files)}
          />
        </div>

        {/* Selected files list */}
        {selectedFiles.length > 0 && (
          <div className="mt-3 space-y-2">
            {selectedFiles.map((file, idx) => (
              <div
                key={`${file.name}_${file.size}`}
                className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs ring-1 ring-slate-200/70"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {file.name.toLowerCase().endsWith('.zip') ? (
                    <FolderArchive className="h-4 w-4 shrink-0 text-amber-600" />
                  ) : (
                    <FileSpreadsheet className="h-4 w-4 shrink-0 text-[#0d6e5b]" />
                  )}
                  <span className="truncate font-medium text-slate-800">{file.name}</span>
                  <span className="shrink-0 text-slate-400">
                    {(file.size / 1024).toFixed(1)} KB
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedFiles((prev) => prev.filter((_, i) => i !== idx))
                  }
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700"
                  aria-label="移除文件"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* 6-digit ZIP password input */}
        <div className="mt-4">
          <label
            htmlFor="zip-password"
            className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-700"
          >
            <Lock className="h-3.5 w-3.5 text-slate-500" />
            加密压缩包解压密码（6 位数字，未加密文件可留空）
          </label>
          <div className="relative">
            <input
              id="zip-password"
              type={showPwd ? 'text' : 'password'}
              inputMode="numeric"
              autoComplete="off"
              maxLength={12}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="输入微信/支付宝发送的 6 位数字解压密码"
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pr-10 pl-3.5 text-sm tracking-wider text-slate-900 placeholder:tracking-normal placeholder:text-slate-400 focus:border-[#0d6e5b] focus:ring-2 focus:ring-[#0d6e5b]/15 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowPwd((v) => !v)}
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:text-slate-700"
              aria-label={showPwd ? '隐藏密码' : '显示密码'}
            >
              {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Submit import button */}
        <button
          type="button"
          disabled={selectedFiles.length === 0 || isBusy}
          onClick={handleRunImport}
          className="mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#0d6e5b] px-4 py-3 text-sm font-semibold text-white shadow-xs transition active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400"
        >
          {isBusy ? (
            <>
              <RefreshCw className="h-4 w-4 animate-spin" />
              <span>{progressText || '正在本地解析...'}</span>
            </>
          ) : (
            <>
              <Upload className="h-4 w-4" />
              <span>
                {selectedFiles.length > 0
                  ? `开始本地解析导入（${selectedFiles.length} 个文件）`
                  : '请先选择账单文件'}
              </span>
            </>
          )}
        </button>

        {errorMsg && (
          <div className="mt-3 flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2.5 text-xs text-rose-700 ring-1 ring-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {/* Import summary card */}
      {lastSummary && (
        <section className="animate-card-enter rounded-2xl bg-white p-4 shadow-xs ring-1 ring-slate-200/80">
          <div className="mb-3 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              本地解析完成（共 {lastSummary.fileCount} 份账单）
            </h3>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-slate-50 px-2 py-2.5">
              <div className="text-lg font-bold text-[#0d6e5b] tabular-nums">
                {lastSummary.addedCount}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">新增入库</div>
            </div>
            <div className="rounded-xl bg-slate-50 px-2 py-2.5">
              <div className="text-lg font-bold text-slate-700 tabular-nums">
                {lastSummary.duplicateCount}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">防重跳过</div>
            </div>
            <div className="rounded-xl bg-slate-50 px-2 py-2.5">
              <div className="text-lg font-bold text-slate-500 tabular-nums">
                {lastSummary.ignoredCount}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">关闭/无效忽略</div>
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px]">
            <span className="rounded-full bg-sky-50 px-2.5 py-1 font-medium text-sky-700">
              退款冲抵 {lastSummary.refundOffsetCount} 笔
            </span>
            {lastSummary.doubleNeutralRefundCount > 0 && (
              <span className="rounded-full bg-amber-50 px-2.5 py-1 font-medium text-amber-800">
                双不计收支保护 {lastSummary.doubleNeutralRefundCount} 笔
              </span>
            )}
            <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-600">
              中性流转 {lastSummary.neutralCount} 笔
            </span>
            <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-medium text-emerald-700">
              待确认商户 {lastSummary.pendingGroupCount} 组
            </span>
          </div>

          <div className="mt-3.5 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('triage')}
              className="flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-[#0d6e5b] px-3 py-2 text-xs font-semibold text-white active:scale-[0.98]"
            >
              去待归类 ({lastSummary.pendingGroupCount})
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('report')}
              className="flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200/70 active:scale-[0.98]"
            >
              查看月度报表
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      )}

      {/* Prominent Mock Test Data Loader */}
      <section className="rounded-2xl border border-[#0d6e5b]/25 bg-gradient-to-br from-white to-[#f0f9f6] p-4 shadow-xs">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Sparkles className="h-4 w-4 text-[#0d6e5b]" />
              零文件快速验收体验
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              一键导入内置的微信 + 支付宝双月模拟账单（含 ¥ 符号、支付宝尾空格、交易关闭、零钱通、全额/部分退款、双不计收支保护、同名转账合并与跨月退款）。
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={isBusy}
          onClick={onLoadMockData}
          className="mt-3.5 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-[#0d6e5b] bg-white px-4 py-2.5 text-sm font-semibold text-[#0d6e5b] shadow-2xs transition hover:bg-[#eaf5f2] active:scale-[0.99] disabled:opacity-50"
        >
          <Sparkles className="h-4 w-4" />
          加载模拟测试账单
        </button>

        {totalTxCount > 0 && (
          <p className="mt-2 text-center text-[11px] text-slate-500">
            当前本机已保存 <span className="font-semibold text-slate-700 tabular-nums">{totalTxCount}</span> 笔去重账单记录
          </p>
        )}
      </section>
    </div>
  );
}

/* ============================================================================
 * 2. TRIAGE VIEW (PENDING CARDS)
 * ========================================================================== */
interface TriageViewProps {
  groups: TriageGroup[];
  onClassifyGroup: (group: TriageGroup, category: Category, remember: boolean) => Promise<void>;
  onNavigate: (tab: 'import' | 'report') => void;
}

export function TriageView({ groups, onClassifyGroup, onNavigate }: TriageViewProps) {
  const [remember, setRemember] = useState(true);
  const [skippedKeys, setSkippedKeys] = useState<string[]>([]);

  // Order groups so skipped cards move to the end of the deck
  const orderedGroups = [
    ...groups.filter((g) => !skippedKeys.includes(g.key)),
    ...groups.filter((g) => skippedKeys.includes(g.key)),
  ];

  const activeGroup = orderedGroups[0];
  const totalPendingTxs = groups.reduce((s, g) => s + g.count, 0);

  if (!activeGroup) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl bg-white px-6 py-14 text-center shadow-xs ring-1 ring-slate-200/80">
        <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
          <CheckCircle2 className="h-8 w-8" />
        </div>
        <h2 className="text-base font-bold text-slate-900">所有月份账单均已归类完毕</h2>
        <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-slate-500">
          没有遗留的陌生大额消费或个人微信转账。你可以直接查看月度收支报表，或继续导入新账单。
        </p>
        <div className="mt-5 flex w-full max-w-xs gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('report')}
            className="flex-1 rounded-xl bg-[#0d6e5b] py-2.5 text-xs font-semibold text-white active:scale-[0.98]"
          >
            查看月度报表
          </button>
          <button
            type="button"
            onClick={() => onNavigate('import')}
            className="flex-1 rounded-xl bg-slate-100 py-2.5 text-xs font-semibold text-slate-700 active:scale-[0.98]"
          >
            导入新账单
          </button>
        </div>
      </div>
    );
  }

  const sections = getTriageCategorySections(activeGroup.direction);
  const isIncome = activeGroup.direction === 'income';

  const handleSelect = async (category: Category) => {
    const shouldRemember = remember;
    await onClassifyGroup(activeGroup, category, shouldRemember);
    setSkippedKeys((prev) => prev.filter((k) => k !== activeGroup.key));
    setRemember(true);
  };

  const handleSkip = () => {
    if (orderedGroups.length <= 1) return;
    setSkippedKeys((prev) => [...prev.filter((k) => k !== activeGroup.key), activeGroup.key]);
  };

  return (
    <div className="space-y-3.5 pb-6">
      {/* Top remaining counter */}
      <div className="flex items-center justify-between rounded-2xl bg-white px-4 py-3 shadow-xs ring-1 ring-slate-200/80">
        <div>
          <div className="text-xs text-slate-500">所有月份未确认队列</div>
          <div className="mt-0.5 text-sm font-semibold text-slate-900">
            剩余 <span className="text-base font-bold text-[#0d6e5b] tabular-nums">{groups.length}</span> 组商户
            <span className="ml-1.5 text-xs font-normal text-slate-500">
              （共 {totalPendingTxs} 笔流水）
            </span>
          </div>
        </div>
        {orderedGroups.length > 1 && (
          <button
            type="button"
            onClick={handleSkip}
            className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200/70"
          >
            跳过此组
          </button>
        )}
      </div>

      {/* Active Triage Card */}
      <article
        key={activeGroup.key}
        className="animate-card-enter rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/90"
      >
        {/* Direction + Month + Platform subtitle */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              isIncome
                ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80'
                : 'bg-slate-100 text-slate-700 ring-1 ring-slate-200'
            }`}
          >
            {isIncome ? (
              <ArrowDownLeft className="h-3.5 w-3.5" />
            ) : (
              <ArrowUpRight className="h-3.5 w-3.5" />
            )}
            {isIncome ? '收入 / 收款项' : '支出 / 付款项'}
          </span>

          <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200/80">
            所属月份：{activeGroup.months.join('、')}
          </span>

          {activeGroup.platforms.map((p) => (
            <PlatformBadge key={p} platform={p} />
          ))}
        </div>

        {/* Counterparty & Total Amount */}
        <div className="mt-3 flex items-baseline justify-between gap-3">
          <h2 className="min-w-0 break-all text-xl font-bold text-slate-900">
            {activeGroup.counterparty}
          </h2>
          <div className="shrink-0 text-right">
            <div
              className={`text-2xl font-bold tabular-nums ${
                isIncome ? 'text-emerald-600' : 'text-slate-900'
              }`}
            >
              {isIncome ? '+' : '-'}¥{formatCents(activeGroup.totalCents)}
            </div>
            <div className="text-xs text-slate-500">合并 {activeGroup.count} 笔</div>
          </div>
        </div>

        {/* Latest 2 transaction details */}
        <div className="mt-3 space-y-1.5 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200/60">
          <div className="text-[11px] font-medium text-slate-400">
            最近明细（展示最多 2 笔）
          </div>
          {activeGroup.recentItems.map((item) => (
            <div
              key={item.id}
              className="flex items-start justify-between gap-2 text-xs text-slate-700"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-slate-800">
                  {item.product || item.tradeType || '无商品说明'}
                  {item.remark && item.remark !== '/' ? ` · ${item.remark}` : ''}
                </div>
                <div className="text-[11px] text-slate-400 tabular-nums">
                  {item.tradeTime.slice(0, 16)} · {item.tradeType || item.status}
                </div>
              </div>
              <div className="shrink-0 font-semibold text-slate-700 tabular-nums">
                ¥{formatCents(item.amountCents)}
              </div>
            </div>
          ))}
        </div>

        {/* Remember counterparty checkbox */}
        <label className="mt-3.5 flex cursor-pointer items-start gap-2.5 rounded-xl bg-[#f7faf9] px-3 py-2.5 ring-1 ring-[#0d6e5b]/15">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#0d6e5b]"
          />
          <div className="text-xs leading-snug">
            <div className="font-medium text-slate-800">
              记住该交易对方，以后每月自动归类
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              按「{activeGroup.counterparty} ({isIncome ? '收入' : '支出'})」独立记忆；淘宝/拼多多混合商户可取消勾选
            </div>
          </div>
        </label>

        {/* Tactile Category Buttons */}
        <div className="mt-4 space-y-3.5">
          {sections.map((section) => (
            <div key={section.title}>
              <div className="mb-2 text-[11px] font-semibold tracking-wide text-slate-400">
                {section.title}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {section.categories.map((cat) => {
                  const toneStyle =
                    section.tone === 'income'
                      ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900 hover:bg-emerald-100/80'
                      : section.tone === 'work'
                        ? 'border-amber-200 bg-amber-50/50 text-amber-950 hover:bg-amber-100/70'
                        : section.tone === 'special'
                          ? 'border-slate-300 bg-slate-100/80 text-slate-800 hover:bg-slate-200/80'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-[#0d6e5b]/50 hover:bg-[#eaf5f2]/50';

                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => handleSelect(cat)}
                      className={`flex min-h-[46px] items-center justify-center rounded-xl border px-2.5 py-2 text-center text-[13px] font-semibold transition active:scale-[0.97] ${toneStyle}`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </article>
    </div>
  );
}

/* ============================================================================
 * 3. MONTHLY REPORT VIEW
 * ========================================================================== */
interface ReportViewProps {
  months: string[];
  selectedMonth: string;
  stats: MonthlyStats;
  onSelectMonth: (month: string) => void;
  onChangeTxCategory: (txId: string, newCat: Category) => Promise<void>;
  onExportCsv: () => void;
  onNavigate: (tab: 'import' | 'triage') => void;
}

export function ReportView({
  months,
  selectedMonth,
  stats,
  onSelectMonth,
  onChangeTxCategory,
  onExportCsv,
  onNavigate,
}: ReportViewProps) {
  const [expandedCat, setExpandedCat] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const hasData =
    stats.totalIncomeCents > 0 ||
    stats.grossExpenseCents > 0 ||
    stats.refundTransactions.length > 0 ||
    stats.partnerTransactions.length > 0 ||
    stats.neutralTransactions.length > 0;

  if (months.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl bg-white px-6 py-14 text-center shadow-xs ring-1 ring-slate-200/80">
        <h2 className="text-base font-bold text-slate-900">暂无账单数据</h2>
        <p className="mt-1.5 text-xs text-slate-500">
          请先在「导入」页选择微信/支付宝账单，或点击「加载模拟测试账单」体验完整报表。
        </p>
        <button
          type="button"
          onClick={() => onNavigate('import')}
          className="mt-4 rounded-xl bg-[#0d6e5b] px-5 py-2.5 text-xs font-semibold text-white"
        >
          前往导入账单
        </button>
      </div>
    );
  }

  const maxExpenseBar = Math.max(
    1,
    ...stats.expenseBreakdown.map((item) => Math.max(0, item.netCents)),
  );
  const totalPositiveExpense = Math.max(
    1,
    stats.expenseBreakdown.reduce((s, item) => s + Math.max(0, item.netCents), 0),
  );
  const totalPositiveIncome = Math.max(1, stats.totalIncomeCents);

  const drawerBadgeCount =
    stats.refundTransactions.length +
    stats.partnerTransactions.length +
    stats.neutralTransactions.length;

  return (
    <div className="space-y-4 pb-6">
      {/* Lightweight Month Selector */}
      <div className="no-scrollbar flex items-center gap-2 overflow-x-auto py-0.5">
        {months.map((m) => {
          const active = selectedMonth === m;
          return (
            <button
              key={m}
              type="button"
              onClick={() => onSelectMonth(m)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold tabular-nums transition ${
                active
                  ? 'bg-[#0d6e5b] text-white shadow-xs'
                  : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'
              }`}
            >
              {m}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => onSelectMonth('ALL')}
          className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
            selectedMonth === 'ALL'
              ? 'bg-[#0d6e5b] text-white shadow-xs'
              : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'
          }`}
        >
          全部汇总
        </button>
      </div>

      {/* Pending triage nudge */}
      {stats.pendingCount > 0 && (
        <button
          type="button"
          onClick={() => onNavigate('triage')}
          className="flex w-full items-center justify-between rounded-xl bg-amber-50 px-3.5 py-2.5 text-left text-xs font-medium text-amber-900 ring-1 ring-amber-200/80"
        >
          <span>
            当前范围有 <strong className="tabular-nums">{stats.pendingCount}</strong> 笔流水待确认归类（暂按默认分类计入）
          </span>
          <span className="ml-2 shrink-0 font-semibold text-amber-800">去归类 →</span>
        </button>
      )}

      {/* Core KPI Hero Card */}
      <section className="rounded-2xl bg-[#0d6e5b] p-4 text-white shadow-sm">
        <div className="flex items-center justify-between text-xs text-emerald-100/90">
          <span>{selectedMonth === 'ALL' ? '全部汇总净结余' : `${selectedMonth} 月度净结余`}</span>
          <span className="rounded-full bg-white/15 px-2 py-0.5 text-[11px]">
            整数分精确核算
          </span>
        </div>
        <div className="mt-1.5 text-3xl font-bold tracking-tight tabular-nums">
          {stats.netBalanceCents >= 0 ? '+' : ''}¥{formatCents(stats.netBalanceCents)}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/15 pt-3.5">
          <div>
            <div className="text-[11px] text-emerald-100/80">总有效收入</div>
            <div className="mt-0.5 text-lg font-bold tabular-nums">
              ¥{formatCents(stats.totalIncomeCents)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-emerald-100/80">
              总有效支出
              {stats.totalRefundOffsetCents > 0
                ? `（已减退款 ¥${formatCents(stats.totalRefundOffsetCents)}）`
                : ''}
            </div>
            <div className="mt-0.5 text-lg font-bold tabular-nums">
              ¥{formatCents(stats.totalExpenseCents)}
            </div>
          </div>
        </div>
      </section>

      {/* Work Business Net vs Personal Life Spend */}
      <section className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-white p-3.5 shadow-xs ring-1 ring-slate-200/80">
          <div className="text-xs font-medium text-amber-700">工作业务净收益</div>
          <div
            className={`mt-1 text-xl font-bold tabular-nums ${
              stats.workNetCents >= 0 ? 'text-emerald-700' : 'text-rose-600'
            }`}
          >
            {stats.workNetCents >= 0 ? '+' : ''}¥{formatCents(stats.workNetCents)}
          </div>
          <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-500 tabular-nums">
            <div>业务收入 ¥{formatCents(stats.workIncomeCents)}</div>
            <div>业务支出 ¥{formatCents(stats.workExpenseCents)}</div>
          </div>
        </div>

        <div className="rounded-2xl bg-white p-3.5 shadow-xs ring-1 ring-slate-200/80">
          <div className="text-xs font-medium text-slate-600">个人生活总开销</div>
          <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
            ¥{formatCents(stats.personalExpenseCents)}
          </div>
          <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-500 tabular-nums">
            <div>
              占总支出{' '}
              {stats.totalExpenseCents > 0
                ? `${Math.round((stats.personalExpenseCents / stats.totalExpenseCents) * 100)}%`
                : '0%'}
            </div>
            <div>不含伴侣往来与中性流转</div>
          </div>
        </div>
      </section>

      {/* Expense Breakdown Ranking */}
      <section className="rounded-2xl bg-white p-4 shadow-xs ring-1 ring-slate-200/80">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">支出分类占比与排行</h3>
          <span className="text-[11px] text-slate-400">点击分类展开改单笔</span>
        </div>

        {stats.expenseBreakdown.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-400">该时段暂无有效支出记录</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {stats.expenseBreakdown.map((item) => {
              const rowKey = `exp_${item.category}`;
              const isOpen = expandedCat === rowKey;
              const pct =
                item.netCents > 0
                  ? Math.round((item.netCents / totalPositiveExpense) * 100)
                  : 0;
              const barWidth =
                item.netCents > 0
                  ? Math.max(4, Math.round((item.netCents / maxExpenseBar) * 100))
                  : 0;
              const isWork = item.group === 'work_expense';

              return (
                <div key={rowKey} className="py-2.5 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => setExpandedCat(isOpen ? null : rowKey)}
                    className="w-full text-left"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {isOpen ? (
                          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                        )}
                        <span className="truncate text-sm font-medium text-slate-800">
                          {item.category}
                        </span>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            isWork
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {isWork ? '工作' : '生活'}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {item.count}笔
                        </span>
                      </div>
                      <div className="shrink-0 text-right">
                        <span className="text-sm font-bold text-slate-900 tabular-nums">
                          ¥{formatCents(item.netCents)}
                        </span>
                        <span className="ml-1.5 text-[11px] text-slate-400 tabular-nums">
                          {pct}%
                        </span>
                      </div>
                    </div>

                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full rounded-full transition-all ${
                          isWork ? 'bg-amber-500' : 'bg-[#0d6e5b]'
                        }`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </button>

                  {isOpen && (
                    <div className="mt-2.5 space-y-2 rounded-xl bg-slate-50 p-2.5">
                      {item.transactions.map((tx) => (
                        <TransactionInlineRow
                          key={tx.id}
                          tx={tx}
                          onChangeCategory={onChangeTxCategory}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Income Breakdown Ranking */}
      <section className="rounded-2xl bg-white p-4 shadow-xs ring-1 ring-slate-200/80">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">工作 / 业务收入构成</h3>
          <span className="text-[11px] text-slate-400">
            合计 ¥{formatCents(stats.totalIncomeCents)}
          </span>
        </div>

        {stats.incomeBreakdown.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-400">该时段暂无有效业务收入记录</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {stats.incomeBreakdown.map((item) => {
              const rowKey = `inc_${item.category}`;
              const isOpen = expandedCat === rowKey;
              const pct = Math.round((item.netCents / totalPositiveIncome) * 100);

              return (
                <div key={rowKey} className="py-2.5 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => setExpandedCat(isOpen ? null : rowKey)}
                    className="w-full text-left"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {isOpen ? (
                          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                        )}
                        <span className="truncate text-sm font-medium text-slate-800">
                          {item.category}
                        </span>
                        <span className="text-[11px] text-slate-400">{item.count}笔</span>
                      </div>
                      <div className="shrink-0">
                        <span className="text-sm font-bold text-emerald-700 tabular-nums">
                          +¥{formatCents(item.netCents)}
                        </span>
                        <span className="ml-1.5 text-[11px] text-slate-400 tabular-nums">
                          {pct}%
                        </span>
                      </div>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-emerald-500"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  </button>

                  {isOpen && (
                    <div className="mt-2.5 space-y-2 rounded-xl bg-slate-50 p-2.5">
                      {item.transactions.map((tx) => (
                        <TransactionInlineRow
                          key={tx.id}
                          tx={tx}
                          onChangeCategory={onChangeTxCategory}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Refund Offset & Neutral Flows Collapsible Audit Drawer */}
      <section className="overflow-hidden rounded-2xl bg-white shadow-xs ring-1 ring-slate-200/80">
        <button
          type="button"
          onClick={() => setDrawerOpen((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left hover:bg-slate-50/70"
        >
          <div>
            <div className="text-sm font-bold text-slate-900">
              退款冲抵与中性流转核对抽屉
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              退款冲抵 {stats.refundTransactions.length} 笔 · 伴侣往来{' '}
              {stats.partnerTransactions.length} 笔 · 中性流转{' '}
              {stats.neutralTransactions.length} 笔
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {drawerBadgeCount > 0 && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700 tabular-nums">
                {drawerBadgeCount}
              </span>
            )}
            {drawerOpen ? (
              <ChevronDown className="h-4 w-4 text-slate-500" />
            ) : (
              <ChevronRight className="h-4 w-4 text-slate-500" />
            )}
          </div>
        </button>

        {drawerOpen && (
          <div className="space-y-4 border-t border-slate-100 px-4 py-3.5">
            {/* Refund Offset Sub-list */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-xs font-semibold text-sky-800">
                  退款与支出冲抵明细（已自动从总支出扣除）
                </h4>
                <span className="text-xs font-semibold text-sky-700 tabular-nums">
                  -¥{formatCents(stats.totalRefundOffsetCents)}
                </span>
              </div>
              {stats.refundTransactions.length === 0 ? (
                <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-400">
                  该时段无支出冲抵退款
                </p>
              ) : (
                <div className="space-y-2">
                  {stats.refundTransactions.map((tx) => (
                    <div
                      key={tx.id}
                      className="rounded-xl bg-sky-50/50 p-3 ring-1 ring-sky-200/70"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <PlatformBadge platform={tx.platform} />
                            <span className="truncate text-xs font-semibold text-slate-800">
                              {tx.counterparty}
                            </span>
                            {tx.isCrossMonthRefund ? (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                                跨月退款
                              </span>
                            ) : (
                              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                                已匹配原支出
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-[11px] text-slate-500">
                            {tx.tradeTime.slice(0, 16)} · {tx.product || tx.status}
                          </div>
                        </div>
                        <div className="shrink-0 text-sm font-bold text-sky-700 tabular-nums">
                          -¥{formatCents(tx.amountCents)}
                        </div>
                      </div>

                      <div className="mt-2 flex items-center justify-between gap-2 border-t border-sky-200/50 pt-2">
                        <span className="text-[11px] text-slate-500">冲抵目标支出分类：</span>
                        <select
                          aria-label={`修改 ${tx.counterparty} 退款冲抵分类`}
                          value={tx.category}
                          onChange={(e) =>
                            onChangeTxCategory(tx.id, e.target.value as Category)
                          }
                          className="rounded-lg border border-sky-200 bg-white px-2 py-1 text-xs font-medium text-slate-800 focus:border-[#0d6e5b] focus:outline-none"
                        >
                          {EXPENSE_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                          <option value="中性资金流转">中性资金流转（不冲抵支出）</option>
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Partner & Family Transfers */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-xs font-semibold text-slate-700">
                  伴侣与家人内部往来（不计入净收支）
                </h4>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  收 ¥{formatCents(stats.partnerInCents)} / 支 ¥
                  {formatCents(stats.partnerOutCents)}
                </span>
              </div>
              {stats.partnerTransactions.length === 0 ? (
                <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-400">
                  暂无伴侣与家人往来记录
                </p>
              ) : (
                <div className="space-y-2 rounded-xl bg-slate-50 p-2.5">
                  {stats.partnerTransactions.map((tx) => (
                    <TransactionInlineRow
                      key={tx.id}
                      tx={tx}
                      onChangeCategory={onChangeTxCategory}
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Neutral Flows */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-xs font-semibold text-slate-700">
                  中性资金流转（零钱通/还款/双不计收支保护）
                </h4>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  ¥{formatCents(stats.neutralTotalCents)}
                </span>
              </div>
              {stats.neutralTransactions.length === 0 ? (
                <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-400">
                  暂无中性资金流转记录
                </p>
              ) : (
                <div className="space-y-2">
                  {stats.neutralTransactions.map((tx) => (
                    <div
                      key={tx.id}
                      className="rounded-xl bg-slate-50 p-2.5 text-xs ring-1 ring-slate-200/70"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <PlatformBadge platform={tx.platform} />
                            <span className="font-medium text-slate-800">
                              {tx.counterparty}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {tx.tradeTime.slice(0, 16)} · {tx.product || tx.tradeType}
                          </div>
                          {tx.neutralReason && (
                            <div className="mt-1 inline-block rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-800">
                              {tx.neutralReason}
                            </div>
                          )}
                        </div>
                        <div className="shrink-0 font-semibold text-slate-600 tabular-nums">
                          ¥{formatCents(tx.amountCents)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Export Monthly Summary CSV Button */}
      {hasData && (
        <button
          type="button"
          onClick={onExportCsv}
          className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-800 shadow-2xs transition hover:bg-slate-50 active:scale-[0.99]"
        >
          <Download className="h-4 w-4 text-[#0d6e5b]" />
          导出{selectedMonth === 'ALL' ? '全部汇总' : `${selectedMonth} 分类汇总`} CSV
        </button>
      )}
    </div>
  );
}

function TransactionInlineRow({
  tx,
  onChangeCategory,
}: {
  tx: BillTransaction;
  onChangeCategory: (txId: string, newCat: Category) => Promise<void>;
}) {
  const isRefund = tx.kind === 'refund_offset';
  const isIncome = tx.kind === 'income';
  return (
    <div className="rounded-lg bg-white p-2.5 text-xs ring-1 ring-slate-200/70">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <PlatformBadge platform={tx.platform} />
            <span className="truncate font-semibold text-slate-800">{tx.counterparty}</span>
            {isRefund && (
              <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-700">
                退款冲抵
              </span>
            )}
            {tx.needsConfirm && (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                待确认
              </span>
            )}
          </div>
          <div className="mt-0.5 truncate text-[11px] text-slate-500">
            {tx.tradeTime.slice(0, 16)} · {tx.product || tx.tradeType || tx.status}
          </div>
        </div>
        <div
          className={`shrink-0 font-bold tabular-nums ${
            isRefund
              ? 'text-sky-700'
              : isIncome
                ? 'text-emerald-700'
                : 'text-slate-900'
          }`}
        >
          {isRefund
            ? `-¥${formatCents(tx.amountCents)}`
            : isIncome
              ? `+¥${formatCents(tx.amountCents)}`
              : `¥${formatCents(tx.amountCents)}`}
        </div>
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-100 pt-1.5">
        <span className="text-[11px] text-slate-400">单独改分类</span>
        <select
          aria-label={`修改 ${tx.counterparty} 分类`}
          value={tx.category}
          onChange={(e) => onChangeCategory(tx.id, e.target.value as Category)}
          className="max-w-[190px] rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 focus:border-[#0d6e5b] focus:bg-white focus:outline-none"
        >
          {ALL_CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>
              {cat} ({CATEGORY_GROUP_MAP[cat] === 'work_income'
                ? '收入'
                : CATEGORY_GROUP_MAP[cat] === 'work_expense'
                  ? '工作'
                  : CATEGORY_GROUP_MAP[cat] === 'personal_expense'
                    ? '生活'
                    : '特殊'})
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

/* ============================================================================
 * 4. DICTIONARY & BACKUP VIEW
 * ========================================================================== */
interface DictBackupViewProps {
  rules: MerchantRule[];
  txCount: number;
  onDeleteRule: (key: string) => Promise<void>;
  onExportBackup: () => void;
  onImportBackup: (file: File) => Promise<void>;
  onClearAll: () => Promise<void>;
}

export function DictBackupView({
  rules,
  txCount,
  onDeleteRule,
  onExportBackup,
  onImportBackup,
  onClearAll,
}: DictBackupViewProps) {
  const [query, setQuery] = useState('');
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const backupInputRef = useRef<HTMLInputElement>(null);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredRules = normalizedQuery
    ? rules.filter(
        (r) =>
          r.counterparty.toLowerCase().includes(normalizedQuery) ||
          r.category.toLowerCase().includes(normalizedQuery),
      )
    : rules;

  const handleBackupSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await onImportBackup(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Backup & Restore Card */}
      <section className="rounded-2xl bg-white p-4 shadow-xs ring-1 ring-slate-200/80">
        <h2 className="text-sm font-bold text-slate-900">规则与历史账单备份</h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          当前本地已存 <strong className="text-slate-700 tabular-nums">{rules.length}</strong> 条记忆规则、
          <strong className="text-slate-700 tabular-nums"> {txCount}</strong> 笔账单明细。换机或清理浏览器缓存前请先导出 JSON 备份。
        </p>

        <div className="mt-3.5 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onExportBackup}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#0d6e5b] px-3 py-2.5 text-xs font-semibold text-white active:scale-[0.98]"
          >
            <Download className="h-3.5 w-3.5" />
            导出规则与备份 (.json)
          </button>

          <button
            type="button"
            onClick={() => backupInputRef.current?.click()}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 active:scale-[0.98]"
          >
            <Upload className="h-3.5 w-3.5" />
            导入备份 (.json)
          </button>
          <input
            ref={backupInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={handleBackupSelect}
          />
        </div>
      </section>

      {/* Memory Dictionary List */}
      <section className="rounded-2xl bg-white p-4 shadow-xs ring-1 ring-slate-200/80">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">
            本地记忆词典（{rules.length}）
          </h2>
          <span className="text-[11px] text-slate-400">按交易对方 + 方向区分</span>
        </div>

        <div className="relative mb-3">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索交易对方或分类名称..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0d6e5b] focus:bg-white focus:outline-none"
          />
        </div>

        {filteredRules.length === 0 ? (
          <div className="rounded-xl bg-slate-50 py-8 text-center text-xs text-slate-400">
            {rules.length === 0
              ? '暂无已记住的规则，在「待归类」页归类时勾选记忆即可自动沉淀。'
              : '未搜索到匹配的词典规则。'}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredRules.map((rule) => (
              <div
                key={rule.key}
                className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium text-slate-800">
                      {rule.counterparty}
                    </span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        rule.direction === 'income'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {rule.direction === 'income' ? '收入' : '支出'}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs text-[#0d6e5b]">→ {rule.category}</div>
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteRule(rule.key)}
                  className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  aria-label={`删除规则 ${rule.counterparty}`}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Danger Zone: Clear All Local Data */}
      <section className="rounded-2xl border border-rose-200/80 bg-white p-4 shadow-xs">
        <h3 className="text-sm font-bold text-rose-700">数据重置</h3>
        <p className="mt-1 text-xs text-slate-500">
          清空本机浏览器 IndexedDB 中保存的所有账单明细与记忆规则。
        </p>
        <button
          type="button"
          onClick={() => setConfirmClearOpen(true)}
          className="mt-3 flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100 active:scale-[0.99]"
        >
          <Trash2 className="h-3.5 w-3.5" />
          清空本地所有数据
        </button>
      </section>

      {/* Second-step confirmation modal */}
      {confirmClearOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">确认清空全部本地数据？</h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              此操作将永久删除本机已导入的 <strong>{txCount}</strong> 笔账单及{' '}
              <strong>{rules.length}</strong> 条记忆词典规则，且无法撤销。建议先导出 .json 备份文件。
            </p>
            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="rounded-xl bg-slate-100 py-2.5 text-xs font-semibold text-slate-700"
              >
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  setConfirmClearOpen(false);
                  await onClearAll();
                }}
                className="flex items-center justify-center gap-1 rounded-xl bg-rose-600 py-2.5 text-xs font-semibold text-white"
              >
                <Check className="h-3.5 w-3.5" />
                确认彻底清空
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
