import { configure, Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';
import * as XLSX from 'xlsx';
import type { Platform, RawBillRow } from './types';

// Explicitly disable Web Workers so offline PWA decompression works deterministically on the main thread.
configure({ useWebWorkers: false });

export interface ExtractedFilePayload {
  fileName: string;
  bytes: Uint8Array;
}

export interface TableParseResult {
  fileName: string;
  platform: Platform;
  rows: RawBillRow[];
  skippedInvalidRows: number;
}

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, '0');
}

export function normalizeCellString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.replace(/^\uFEFF/, '').trim();
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '';
    return String(val).trim();
  }
  return String(val).replace(/^\uFEFF/, '').trim();
}

export function normalizeDateCell(val: unknown): string {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = pad2(val.getMonth() + 1);
    const d = pad2(val.getDate());
    const H = pad2(val.getHours());
    const M = pad2(val.getMinutes());
    const S = pad2(val.getSeconds());
    return `${y}-${m}-${d} ${H}:${M}:${S}`;
  }

  // Handle Excel serial date numbers (e.g., 46082.5123 -> 2026-03-01 12:17:43)
  if (typeof val === 'number' && Number.isFinite(val) && val > 20000 && val < 100000) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y >= 1970 && parsed.y <= 2100) {
      return `${parsed.y}-${pad2(parsed.m)}-${pad2(parsed.d)} ${pad2(parsed.H)}:${pad2(parsed.M)}:${pad2(parsed.S)}`;
    }
  }

  const raw = normalizeCellString(val);
  if (!raw) return '';

  // Normalize YYYY/M/D or YYYY-M-D with optional time into YYYY-MM-DD HH:mm:ss
  const match = raw.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[\sT]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/,
  );
  if (!match) return raw;

  const [, year, month, day, hh = '00', mm = '00', ss = '00'] = match;
  return `${year}-${pad2(Number(month))}-${pad2(Number(day))} ${pad2(Number(hh))}:${pad2(Number(mm))}:${pad2(Number(ss))}`;
}

export function parseAmountToCents(val: unknown): number {
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return Number.NaN;
    return Math.round(Math.abs(val) * 100);
  }
  const cleaned = normalizeCellString(val)
    .replace(/[¥￥,\s+\-元]/g, '')
    .replace(/^(RMB|CNY)/i, '')
    .trim();
  if (!cleaned) return Number.NaN;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return Number.NaN;
  return Math.round(Math.abs(num) * 100);
}

/**
 * Decode CSV raw bytes with strict UTF-8 detection and automatic GB18030 fallback (for Alipay GBK exports).
 */
export function decodeCsvBytes(bytes: Uint8Array): string {
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return utf8.replace(/^\uFEFF/, '');
  } catch {
    const gb = new TextDecoder('gb18030').decode(bytes);
    return gb.replace(/^\uFEFF/, '');
  }
}

/**
 * Built-in RFC 4180 CSV state-machine parser supporting quoted commas, escaped quotes,
 * embedded newlines, trailing spaces, and Alipay tab padding.
 */
export function parseCsvRfc4180(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const clean = text.replace(/^\uFEFF/, '');

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];

    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.trim() === '') {
      // Allow spaces before opening quote (some padded CSV exports)
      field = '';
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }

  return rows;
}

export function parseXlsxBytes(bytes: Uint8Array): unknown[][] {
  const workbook = XLSX.read(bytes, { type: 'array', cellDates: false });
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: '',
    });
    if (rows.length > 0) return rows;
  }
  return [];
}

function detectPlatform(
  preambleLines: string[],
  headers: string[],
  fileName: string,
): Platform {
  const preamble = preambleLines.join(' ');
  if (preamble.includes('支付宝') || headers.includes('交易状态') || headers.includes('交易订单号') || headers.includes('交易分类')) {
    return 'alipay';
  }
  if (preamble.includes('微信支付') || headers.includes('当前状态') || headers.includes('交易单号') || headers.includes('金额(元)')) {
    return 'wechat';
  }
  const lower = fileName.toLowerCase();
  if (lower.includes('支付宝') || lower.includes('alipay')) return 'alipay';
  return 'wechat';
}

function findHeaderCol(headers: string[], candidates: string[]): number {
  for (const name of candidates) {
    const idx = headers.indexOf(name);
    if (idx !== -1) return idx;
  }
  return -1;
}

export function parseTableToRawRows(table: unknown[][], fileName: string): TableParseResult {
  const scanLimit = Math.min(table.length, 40);
  let headerRowIndex = -1;
  let headers: string[] = [];

  for (let i = 0; i < scanLimit; i++) {
    const rawRow = table[i];
    if (!Array.isArray(rawRow)) continue;
    const trimmed = rawRow.map((cell) => normalizeCellString(cell));

    const hasTime = trimmed.includes('交易时间');
    const hasCounterparty = trimmed.includes('交易对方');
    const hasDirection = trimmed.includes('收/支');
    const hasAmount =
      trimmed.includes('金额') ||
      trimmed.includes('金额(元)') ||
      trimmed.includes('金额（元）');

    if (hasTime && hasCounterparty && hasDirection && hasAmount) {
      headerRowIndex = i;
      headers = trimmed;
      break;
    }
  }

  if (headerRowIndex === -1) {
    throw new Error(
      `文件「${fileName}」前 40 行未识别到微信/支付宝账单表头（需包含：交易时间、交易对方、收/支、金额）`,
    );
  }

  const preambleLines = table
    .slice(0, headerRowIndex)
    .map((r) => (Array.isArray(r) ? r.map(normalizeCellString).join(' ') : ''));

  const platform = detectPlatform(preambleLines, headers, fileName);

  const idxTime = findHeaderCol(headers, ['交易时间']);
  const idxCounterparty = findHeaderCol(headers, ['交易对方']);
  const idxDirection = findHeaderCol(headers, ['收/支']);
  const idxAmount = findHeaderCol(headers, ['金额(元)', '金额（元）', '金额']);
  const idxStatus = findHeaderCol(headers, ['当前状态', '交易状态']);
  const idxTradeType = findHeaderCol(headers, ['交易类型', '交易分类']);
  const idxProduct = findHeaderCol(headers, ['商品', '商品说明']);
  const idxTradeNo = findHeaderCol(headers, ['交易单号', '交易订单号']);
  const idxMerchantNo = findHeaderCol(headers, ['商户单号', '商家订单号']);
  const idxPayMethod = findHeaderCol(headers, ['支付方式', '收/付款方式']);
  const idxRemark = findHeaderCol(headers, ['备注']);

  const rows: RawBillRow[] = [];
  let skippedInvalidRows = 0;

  for (let r = headerRowIndex + 1; r < table.length; r++) {
    const rawRow = table[r];
    if (!Array.isArray(rawRow) || rawRow.length === 0) continue;

    // Skip completely empty rows without counting as invalid
    const nonEmpty = rawRow.some((cell) => normalizeCellString(cell) !== '');
    if (!nonEmpty) continue;

    const tradeTime = normalizeDateCell(rawRow[idxTime]);
    if (!/^\d{4}-\d{2}-\d{2}/.test(tradeTime)) {
      skippedInvalidRows++;
      continue;
    }

    const amountCents = parseAmountToCents(rawRow[idxAmount]);
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      skippedInvalidRows++;
      continue;
    }

    const counterparty = normalizeCellString(rawRow[idxCounterparty]) || '未知交易对方';
    const rawDirection = normalizeCellString(rawRow[idxDirection]);
    const status = idxStatus >= 0 ? normalizeCellString(rawRow[idxStatus]) : '';
    const tradeType = idxTradeType >= 0 ? normalizeCellString(rawRow[idxTradeType]) : '';
    const product = idxProduct >= 0 ? normalizeCellString(rawRow[idxProduct]) : '';
    const tradeNo = idxTradeNo >= 0 ? normalizeCellString(rawRow[idxTradeNo]) : '';
    const merchantNo = idxMerchantNo >= 0 ? normalizeCellString(rawRow[idxMerchantNo]) : '';
    const payMethod = idxPayMethod >= 0 ? normalizeCellString(rawRow[idxPayMethod]) : '';
    const remark = idxRemark >= 0 ? normalizeCellString(rawRow[idxRemark]) : '';

    rows.push({
      platform,
      tradeTime,
      month: tradeTime.slice(0, 7),
      counterparty,
      product,
      tradeType,
      rawDirection,
      status,
      payMethod,
      tradeNo,
      merchantNo,
      remark,
      amountCents,
    });
  }

  return { fileName, platform, rows, skippedInvalidRows };
}

export async function extractBillPayloadsFromZip(
  zipBytes: Uint8Array,
  zipFileName: string,
  password?: string,
): Promise<ExtractedFilePayload[]> {
  const trimmedPwd = password?.trim() || undefined;
  const reader = new ZipReader(new Uint8ArrayReader(zipBytes), {
    password: trimmedPwd,
    useWebWorkers: false,
  });

  try {
    const entries = await reader.getEntries();
    const results: ExtractedFilePayload[] = [];

    for (const entry of entries) {
      if (entry.directory) continue;
      const lower = entry.filename.toLowerCase();
      if (lower.includes('__macosx/')) continue;
      if (!lower.endsWith('.csv') && !lower.endsWith('.xlsx')) continue;
      if (!entry.getData) continue;

      try {
        const bytes = await entry.getData(new Uint8ArrayWriter(), {
          password: trimmedPwd,
          useWebWorkers: false,
        });
        results.push({
          fileName: entry.filename.split('/').pop() || entry.filename,
          bytes,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          /password|encrypted|invalid signature|wrong|decryption/i.test(msg) ||
          entry.encrypted
        ) {
          throw new Error(
            `压缩包「${zipFileName}」解压失败：密码为空或 6 位解压密码不正确，请核对微信/支付宝邮件中的密码后重试。`,
          );
        }
        throw new Error(`压缩包「${zipFileName}」读取内部文件失败：${msg}`);
      }
    }

    if (results.length === 0) {
      throw new Error(`压缩包「${zipFileName}」中未找到 .csv 或 .xlsx 账单文件。`);
    }

    return results;
  } finally {
    await reader.close();
  }
}

export async function parseBillFileBytes(
  fileName: string,
  bytes: Uint8Array,
  password?: string,
): Promise<TableParseResult[]> {
  const lower = fileName.toLowerCase();

  if (lower.endsWith('.zip')) {
    const extracted = await extractBillPayloadsFromZip(bytes, fileName, password);
    const results: TableParseResult[] = [];
    for (const payload of extracted) {
      const sub = await parseBillFileBytes(payload.fileName, payload.bytes);
      results.push(...sub);
    }
    return results;
  }

  if (lower.endsWith('.xlsx')) {
    const table = parseXlsxBytes(bytes);
    return [parseTableToRawRows(table, fileName)];
  }

  if (lower.endsWith('.csv')) {
    const text = decodeCsvBytes(bytes);
    const table = parseCsvRfc4180(text);
    return [parseTableToRawRows(table, fileName)];
  }

  throw new Error(`不支持的文件格式「${fileName}」，请选择 .zip、.csv 或 .xlsx 账单文件。`);
}

export async function parseBrowserFiles(
  files: File[],
  password?: string,
): Promise<TableParseResult[]> {
  const allResults: TableParseResult[] = [];
  for (const file of files) {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const parsed = await parseBillFileBytes(file.name, bytes, password);
    allResults.push(...parsed);
  }
  return allResults;
}
