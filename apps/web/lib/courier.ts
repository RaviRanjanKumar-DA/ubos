import type { CourierRate, ParcelBox, ShipmentStatus } from '@ubos/shared';
import type { Tone } from '@/components/ui';
import { api } from './api';

/** Courier booking and tracking (8.24): the API path and what comes back. */
export const SHIPMENTS = '/api/v1/shipments';
export const courierSend = <T>(path: string, body?: unknown) => api<T>(SHIPMENTS + path, { method: 'POST', body: body ?? {} });

export interface Parcel {
  id: string; dispatchId: string; status: ShipmentStatus; statusText: string | null; awb: string | null; courier: string | null; ratePaise: number | null; valuePaise: number; isCod: boolean; pickupAsked: boolean;
  expectedOn: string | null; city: string | null; steps: { at: string; text: string; place: string }[]; error: string | null; createdAt: string; checkedAt: string | null; deliveredAt: string | null; link: string | null;
}
export interface ParcelRow extends Parcel { dispatch: string; dispatchStatus: string; order: { id: string; number: string }; customer: string }
export interface ParcelList { connected: boolean; problems: number; codPaise: number; spentPaise: number; booked: number; rows: ParcelRow[] }
export interface ParcelTo { name: string; phone: string; email: string | null; address: string; city: string; state: string; pincode: string }
export interface BookStart { number: string; valuePaise: number; foreign: boolean; to: ParcelTo; cod: boolean; box: ParcelBox | null; pickup: string | null; states: string[]; connected: boolean; pickups: { name: string; pincode: string; city: string }[]; problem: string | null }
export type Rates = CourierRate[];

export const PARCEL_TONE: Record<ShipmentStatus, Tone> = { new: 'warn', booked: 'brand', moving: 'brand', out: 'brand', failed: 'bad', delivered: 'ok', returning: 'warn', back: 'warn', lost: 'bad', cancelled: 'grey' };
