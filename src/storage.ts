import type { BackupPayload, BillTransaction, MerchantRule } from './types';

const DB_NAME = 'bill_pwa_local_db';
const DB_VERSION = 1;
const STORE_TX = 'transactions';
const STORE_RULES = 'rules';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前环境不支持 IndexedDB 本地存储'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_TX)) {
        db.createObjectStore(STORE_TX, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_RULES)) {
        db.createObjectStore(STORE_RULES, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('打开本地数据库失败'));
  });
}

function txPromise(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('数据库写入事务失败'));
    tx.onabort = () => reject(tx.error ?? new Error('数据库事务已中止'));
  });
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('数据库读取失败'));
  });
}

export async function loadAllLocalData(): Promise<{
  transactions: BillTransaction[];
  rules: MerchantRule[];
}> {
  const db = await openDb();
  try {
    const tx = db.transaction([STORE_TX, STORE_RULES], 'readonly');
    const [transactions, rules] = await Promise.all([
      reqPromise(tx.objectStore(STORE_TX).getAll() as IDBRequest<BillTransaction[]>),
      reqPromise(tx.objectStore(STORE_RULES).getAll() as IDBRequest<MerchantRule[]>),
    ]);
    return {
      transactions: transactions.sort((a, b) => b.tradeTime.localeCompare(a.tradeTime)),
      rules: rules.sort((a, b) => b.updatedAt - a.updatedAt),
    };
  } finally {
    db.close();
  }
}

export async function putTransactions(transactions: BillTransaction[]): Promise<void> {
  if (transactions.length === 0) return;
  const db = await openDb();
  try {
    const tx = db.transaction(STORE_TX, 'readwrite');
    const store = tx.objectStore(STORE_TX);
    for (const item of transactions) {
      store.put(item);
    }
    await txPromise(tx);
  } finally {
    db.close();
  }
}

export async function replaceAllTransactions(transactions: BillTransaction[]): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE_TX, 'readwrite');
    const store = tx.objectStore(STORE_TX);
    store.clear();
    for (const item of transactions) {
      store.put(item);
    }
    await txPromise(tx);
  } finally {
    db.close();
  }
}

export async function putRule(rule: MerchantRule): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE_RULES, 'readwrite');
    tx.objectStore(STORE_RULES).put(rule);
    await txPromise(tx);
  } finally {
    db.close();
  }
}

export async function deleteRuleByKey(key: string): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE_RULES, 'readwrite');
    tx.objectStore(STORE_RULES).delete(key);
    await txPromise(tx);
  } finally {
    db.close();
  }
}

export async function clearAllLocalData(): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction([STORE_TX, STORE_RULES], 'readwrite');
    tx.objectStore(STORE_TX).clear();
    tx.objectStore(STORE_RULES).clear();
    await txPromise(tx);
  } finally {
    db.close();
  }
}

export async function mergeBackupIntoLocalDb(payload: BackupPayload): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction([STORE_TX, STORE_RULES], 'readwrite');
    const txStore = tx.objectStore(STORE_TX);
    const ruleStore = tx.objectStore(STORE_RULES);
    for (const item of payload.transactions) {
      txStore.put(item);
    }
    for (const rule of payload.rules) {
      ruleStore.put(rule);
    }
    await txPromise(tx);
  } finally {
    db.close();
  }
}

export function serializeBackupJson(
  transactions: BillTransaction[],
  rules: MerchantRule[],
): string {
  const payload: BackupPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    rules,
    transactions,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseBackupJson(jsonText: string): BackupPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('备份文件不是合法的 JSON 格式，请检查文件内容。');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('备份文件结构无效。');
  }

  const obj = parsed as Partial<BackupPayload>;
  if (!Array.isArray(obj.rules) || !Array.isArray(obj.transactions)) {
    throw new Error('备份文件缺少 rules 或 transactions 数组字段。');
  }

  const validRules = obj.rules.filter(
    (r): r is MerchantRule =>
      Boolean(r) &&
      typeof r.key === 'string' &&
      typeof r.counterparty === 'string' &&
      (r.direction === 'income' || r.direction === 'expense') &&
      typeof r.category === 'string',
  );

  const validTxs = obj.transactions.filter(
    (t): t is BillTransaction =>
      Boolean(t) &&
      typeof t.id === 'string' &&
      typeof t.tradeTime === 'string' &&
      typeof t.amountCents === 'number' &&
      Number.isInteger(t.amountCents) &&
      typeof t.category === 'string',
  );

  return {
    version: 1,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    rules: validRules,
    transactions: validTxs,
  };
}

export function triggerTextDownload(
  content: string,
  fileName: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
