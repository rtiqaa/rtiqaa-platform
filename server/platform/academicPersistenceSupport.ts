import crypto from 'node:crypto';
import { getPostgresPool } from '../../src/db/postgres.ts';

export const hasPostgres = (): boolean => {
  if (getPostgresPool()) return true;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('PostgreSQL is required for academic data in production.');
  }
  return false;
};

export const dateOnly = (value: unknown): string => {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};

export const newId = (prefix: string): string => `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
