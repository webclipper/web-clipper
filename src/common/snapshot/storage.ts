import { useEffect, useState, useCallback } from 'react';
import Container from 'typedi';
import { ISyncStorageService } from '@/service/common/storage';
import { SnapshotAccount } from './types';
import {
  SNAPSHOT_ACCOUNTS_STORAGE_KEY,
  DEFAULT_SNAPSHOT_ACCOUNT_ID_KEY,
  isValidSnapshotAccountType,
} from './utils';

export interface SnapshotStorageLike {
  get<T = any>(key: string, defaultValue?: T): T;
  set(key: string, value: any): Promise<void>;
  delete(key: string): Promise<void>;
}

function getDefaultStorage(): SnapshotStorageLike {
  return Container.get(ISyncStorageService);
}

function parseSnapshotAccounts(raw: unknown): SnapshotAccount[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) {
    return [];
  }
  return list.filter(
    (item): item is SnapshotAccount =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as SnapshotAccount).id === 'string' &&
      typeof (item as SnapshotAccount).name === 'string' &&
      isValidSnapshotAccountType((item as SnapshotAccount).type)
  );
}

export function getSnapshotAccounts(
  storage: SnapshotStorageLike = getDefaultStorage()
): SnapshotAccount[] {
  const raw = storage.get(SNAPSHOT_ACCOUNTS_STORAGE_KEY, '[]');
  return parseSnapshotAccounts(raw);
}

export function getDefaultSnapshotAccountId(
  storage: SnapshotStorageLike = getDefaultStorage()
): string | undefined {
  const id = storage.get<string | undefined>(DEFAULT_SNAPSHOT_ACCOUNT_ID_KEY);
  return typeof id === 'string' && id ? id : undefined;
}

export async function addSnapshotAccount(
  account: SnapshotAccount,
  storage: SnapshotStorageLike = getDefaultStorage()
): Promise<SnapshotAccount[]> {
  const accounts = getSnapshotAccounts(storage);
  const nextAccounts = [...accounts, account];
  if (nextAccounts.length === 1 || !getDefaultSnapshotAccountId(storage)) {
    await storage.set(DEFAULT_SNAPSHOT_ACCOUNT_ID_KEY, account.id);
  }
  await storage.set(SNAPSHOT_ACCOUNTS_STORAGE_KEY, JSON.stringify(nextAccounts));
  return nextAccounts;
}

export async function updateSnapshotAccount(
  account: SnapshotAccount,
  storage: SnapshotStorageLike = getDefaultStorage()
): Promise<SnapshotAccount[]> {
  const accounts = getSnapshotAccounts(storage);
  const index = accounts.findIndex((item) => item.id === account.id);
  if (index === -1) {
    return accounts;
  }
  const nextAccounts = [...accounts];
  nextAccounts[index] = account;
  await storage.set(SNAPSHOT_ACCOUNTS_STORAGE_KEY, JSON.stringify(nextAccounts));
  return nextAccounts;
}

export async function deleteSnapshotAccount(
  id: string,
  storage: SnapshotStorageLike = getDefaultStorage()
): Promise<SnapshotAccount[]> {
  const accounts = getSnapshotAccounts(storage);
  const nextAccounts = accounts.filter((item) => item.id !== id);
  const defaultId = getDefaultSnapshotAccountId(storage);
  if (defaultId === id) {
    if (nextAccounts.length > 0) {
      await storage.set(DEFAULT_SNAPSHOT_ACCOUNT_ID_KEY, nextAccounts[0].id);
    } else {
      await storage.delete(DEFAULT_SNAPSHOT_ACCOUNT_ID_KEY);
    }
  }
  await storage.set(SNAPSHOT_ACCOUNTS_STORAGE_KEY, JSON.stringify(nextAccounts));
  return nextAccounts;
}

export async function setDefaultSnapshotAccountId(
  id: string,
  storage: SnapshotStorageLike = getDefaultStorage()
): Promise<void> {
  await storage.set(DEFAULT_SNAPSHOT_ACCOUNT_ID_KEY, id);
}

export function useSnapshotAccounts() {
  const [snapshotAccounts, setSnapshotAccounts] = useState<SnapshotAccount[]>(() =>
    getSnapshotAccounts()
  );
  const [defaultSnapshotAccountId, setDefaultIdState] = useState<string | undefined>(() =>
    getDefaultSnapshotAccountId()
  );

  const reload = useCallback(() => {
    setSnapshotAccounts(getSnapshotAccounts());
    setDefaultIdState(getDefaultSnapshotAccountId());
  }, []);

  useEffect(() => {
    reload();
    const syncStorage = Container.get(ISyncStorageService);
    const disposable = syncStorage.onDidChangeStorage((key) => {
      if (key === SNAPSHOT_ACCOUNTS_STORAGE_KEY || key === DEFAULT_SNAPSHOT_ACCOUNT_ID_KEY) {
        reload();
      }
    });
    return () => {
      disposable?.dispose?.();
    };
  }, [reload]);

  const handleAdd = useCallback(async (account: SnapshotAccount) => {
    const next = await addSnapshotAccount(account);
    setSnapshotAccounts(next);
    setDefaultIdState(getDefaultSnapshotAccountId());
  }, []);

  const handleUpdate = useCallback(async (account: SnapshotAccount) => {
    const next = await updateSnapshotAccount(account);
    setSnapshotAccounts(next);
  }, []);

  const handleDelete = useCallback(async (id: string) => {
    const next = await deleteSnapshotAccount(id);
    setSnapshotAccounts(next);
    setDefaultIdState(getDefaultSnapshotAccountId());
  }, []);

  const handleSetDefault = useCallback(async (id: string) => {
    await setDefaultSnapshotAccountId(id);
    setDefaultIdState(id);
  }, []);

  return {
    snapshotAccounts,
    defaultSnapshotAccountId,
    addSnapshotAccount: handleAdd,
    updateSnapshotAccount: handleUpdate,
    deleteSnapshotAccount: handleDelete,
    setDefaultSnapshotAccountId: handleSetDefault,
  };
}
