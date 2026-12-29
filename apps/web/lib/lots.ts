import type { Freshness, LotIn, LotKind } from '@ubos/shared';
import type { Tone } from '@/components/ui';
import { api } from './api';

/** Batches, serial numbers and expiry dates (8.23): the API path and what comes back. */
export const LOTS = '/api/v1/inventory/lots';
export const saveLots = <T>(path: string, body: unknown, method = 'POST') => api<T>(LOTS + path, { method, body });

export interface LotRow { id: string; code: string; packageId: string; product: string; unit: string; lotKind: LotKind; mfgOn: string | null; expiresOn: string | null; state: Freshness; qty: number; at: { locationId: string; location: string; qty: number }[] }
export interface LooseRow { packageId: string; product: string; lotKind: LotKind; locationId: string; location: string; qty: number }
export interface LotList { today: string; products: number; rows: LotRow[]; more: boolean; loose: LooseRow[]; canManage: boolean }
export interface LotHere { lotId: string; code: string; qty: number; expiresOn: string | null }
export interface LotsHere { lots: LotHere[]; loose: number }
export interface LotPick { lotId: string; qty: number }
export interface LotMove { id: string; kind: string; qty: number; at: string; location: string; by: string; order: { id: string; number: string; customer: string } | null; bill: { id: string; number: string; supplier: string } | null; note: string | null }
export interface LotStory { id: string; code: string; product: string; unit: string; lotKind: LotKind; mfgOn: string | null; expiresOn: string | null; state: Freshness; canManage: boolean; moves: LotMove[] }

export const FRESH_TONE: Record<Freshness, Tone> = { none: 'grey', fresh: 'ok', soon: 'warn', expired: 'bad' };
export const FRESH_NAMES: Record<Freshness, string> = { none: 'No expiry date', fresh: 'Good', soon: 'Ends soon', expired: 'Expired' };
export const LOT_KIND_NAMES: [LotKind, string][] = [['none', 'No numbers'], ['batch', 'Batch and expiry'], ['serial', 'Serial number per piece']];
/** Names of the stock moves, for the ledger and the story of a number. */
export const MOVE_NAMES: Record<string, string> = { receive: 'Received', assign: 'Number given', adjust: 'Count', sale: 'Sold at the counter', transfer_in: 'Transfer in', transfer_out: 'Transfer out', reserve: 'Held for order', release: 'Hold released', dispatch: 'Dispatched', return: 'Returned', sent_back: 'Sent back to supplier' };
/** Rows without a number are left out; empty dates count as none. */
export const cleanLots = (lots: LotIn[]) => lots.filter((l) => l.code.trim()).map((l) => ({ code: l.code.trim(), qty: l.qty, mfgOn: l.mfgOn || null, expiresOn: l.expiresOn || null }));
