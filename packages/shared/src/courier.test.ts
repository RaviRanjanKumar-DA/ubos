import { describe, expect, it } from 'vitest';
import { bestRates, chargedGrams, courierPhone, parcelValue, pinIn, shipmentStatus, sortRates } from './courier';

describe('courier', () => {
  it('reads what the courier says', () => {
    const says: [string, string | null][] = [
      ['AWB Assigned', 'booked'], ['PICKUP SCHEDULED', 'booked'], ['Out For Pickup', 'booked'], ['Pickup Exception', 'booked'], ['PICKED UP', 'moving'], ['Shipped', 'moving'], ['IN TRANSIT-EN-ROUTE', 'moving'],
      ['Reached at Destination Hub', 'moving'], ['OUT FOR DELIVERY', 'out'], ['UNDELIVERED-2nd Attempt', 'failed'], ['Delivered', 'delivered'], ['RTO Initiated', 'returning'], ['RTO IN TRANSIT', 'returning'],
      ['RTO Undelivered', 'returning'], ['RTO Delivered', 'back'], ['RTO Acknowledged', 'back'], ['Lost', 'lost'], ['Canceled', 'cancelled'], ['Partial Delivered', 'failed'], ['QC FAILED', null], ['', null],
    ];
    for (const [text, want] of says) expect([text, shipmentStatus(text)]).toEqual([text, want]);
  });
  it('charges for a big light box', () => {
    expect(chargedGrams({ weightG: 500, lengthCm: 50, breadthCm: 40, heightCm: 30 })).toBe(12_000);
    expect(chargedGrams({ weightG: 500, lengthCm: 10, breadthCm: 10, heightCm: 10 })).toBe(500);
  });
  it('phones and PIN codes', () => {
    expect([courierPhone('+91 98441 00011'), courierPhone('098441-00011'), courierPhone('9844100011'), courierPhone('+1 415 555 2671'), courierPhone(null)]).toEqual(['9844100011', '9844100011', '9844100011', null, null]);
    expect([pinIn('12 MG Road, Bengaluru 560001'), pinIn('Pune 411 001, call 9844100011'), pinIn('from 560001 to 411001'), pinIn('No PIN')]).toEqual(['560001', '411001', null, null]);
  });
  it('sorts offers and marks the best', () => {
    const r = (id: number, ratePaise: number, days: number | null) => ({ id, name: `C${id}`, ratePaise, days, by: null, rating: null, cod: true });
    const rates = [r(1, 9000, 2), r(2, 6000, 5), r(3, 6000, 4)];
    expect(sortRates(rates).map((x) => x.id)).toEqual([3, 2, 1]);
    expect(bestRates(rates)).toEqual({ cheapest: 3, fastest: 1 });
    expect(bestRates(rates.slice(0, 1))).toEqual({ cheapest: null, fastest: null });
  });
  it('value with GST', () => expect(parcelValue([{ qty: 2, pricePaise: 10_000, gstRate: 18 }, { qty: 1, pricePaise: 333, gstRate: 5 }])).toBe(23_950));
});
