'use client';

import { useState } from 'react';
import { GST_STATES } from '@ubos/shared';
import { platformApi } from '@ubos/ui/api';
import { Message } from '@ubos/ui/kit';
import { COMPANY_FIELDS, INVOICE_FIELDS, companyReady, errText, pickForm, sellerBody, type Msg, type SellerField, type SellerForm, type Settings } from '../lib/settings';
import { pageHref } from '../lib/nav';
import { FormPart } from './layout';

interface Props { s: Settings; onSaved: (s: Settings) => void }

/** State and saving shared by the two seller tabs (Company profile, Invoices & bank). */
function useSellerForm<K extends SellerField>({ s, onSaved }: Props, keys: readonly K[]) {
  const [f, setF] = useState<SellerForm<K>>(() => pickForm(s, keys));
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null); setBusy(true);
    try { onSaved(await platformApi<Settings>('/platform/v1/settings/company', { method: 'PUT', body: sellerBody(s, f) })); setMsg({ kind: 'notice', text: 'Saved. New invoices will use these details.' }); }
    catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
    setBusy(false);
  };
  const set = (k: K, upper = false) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: upper ? e.target.value.toUpperCase() : e.target.value });
  const input = (k: K, label: string, p: React.InputHTMLAttributes<HTMLInputElement> = {}, upper = false, hint?: string) => (
    <div className="field"><label htmlFor={`co-${k}`}>{label}</label><input id={`co-${k}`} className="input" value={f[k]} onChange={set(k, upper)} {...p} />{hint && <span className="small muted">{hint}</span>}</div>
  );
  return { f, setF, msg, busy, save, set, input };
}

/** Settings → Company profile: who sells UBOS licences, printed on every new invoice. */
export function CompanyForm(props: Props) {
  const { f, setF, msg, busy, save, set, input } = useSellerForm(props, COMPANY_FIELDS);
  const setGstin = (e: React.ChangeEvent<HTMLInputElement>) => {
    const g = e.target.value.toUpperCase();
    setF({ ...f, sellerGstin: g, sellerStateCode: g.length >= 2 && GST_STATES[g.slice(0, 2)] ? g.slice(0, 2) : f.sellerStateCode, sellerPan: g.length >= 12 && !f.sellerPan ? g.slice(2, 12) : f.sellerPan });
  };
  return (
    <form className="card" onSubmit={save}>
      <FormPart title="Business name" note="Printed on every new invoice. Issued invoices keep the details they were made with.">
        <div className="grid gap-x-3 gap-y-0 md:grid-cols-2">
          {input('sellerName', 'Legal name', { required: true, minLength: 2, maxLength: 160 })}
          {input('sellerTradeName', 'Brand / trade name (optional)', { maxLength: 160 })}
        </div>
      </FormPart>
      <FormPart title="Tax details" note="The GSTIN fills the state and PAN for you.">
        <div className="grid gap-x-3 gap-y-0 md:grid-cols-2">
          <div className="field"><label htmlFor="co-g">GSTIN</label><input id="co-g" className="input" maxLength={15} value={f.sellerGstin} onChange={setGstin} /></div>
          <div className="field"><label htmlFor="co-s">State</label><select id="co-s" className="input" required value={f.sellerStateCode} onChange={set('sellerStateCode')}><option value="">Choose</option>{Object.entries(GST_STATES).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></div>
          {input('sellerPan', 'PAN', { maxLength: 10 }, true)}
          {input('sellerCin', 'CIN (companies only)', { maxLength: 21 }, true)}
        </div>
      </FormPart>
      <FormPart title="Contact and address">
        <div className="grid gap-x-3 gap-y-0 md:grid-cols-2">
          {input('sellerEmail', 'Billing email', { type: 'email', maxLength: 160 })}
          {input('sellerPhone', 'Phone', { maxLength: 20 })}
          {input('sellerWebsite', 'Website', { type: 'url', maxLength: 200, placeholder: 'https://ubos.in' })}
        </div>
        <div className="field"><label htmlFor="co-a">Registered address</label><textarea id="co-a" className="input" rows={2} required minLength={5} maxLength={500} value={f.sellerAddress} onChange={set('sellerAddress')} /></div>
      </FormPart>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <div className="row end"><button className="btn" disabled={busy}>Save company profile</button></div>
    </form>
  );
}

/** Settings → Invoices & bank: invoice numbers and terms, and where customers pay by transfer or UPI. */
export function InvoicingForm(props: Props) {
  const { f, msg, busy, save, set, input } = useSellerForm(props, INVOICE_FIELDS);
  const ready = companyReady(props.s);
  return (
    <form className="card" onSubmit={save}>
      {!ready && <div className="notice">Fill in your <a className="font-semibold underline" href={pageHref('settings', 'company')}>company profile</a> first (name, state and address). Then you can save this tab.</div>}
      <FormPart title="Bank and UPI" note="Shown on invoices and to customers with an order waiting for payment.">
        <div className="grid gap-x-3 gap-y-0 md:grid-cols-2">
          {input('bankAccountName', 'Account holder name', { maxLength: 160 })}
          {input('bankName', 'Bank and branch', { maxLength: 100 })}
          {input('bankAccountNumber', 'Account number', { inputMode: 'numeric', maxLength: 18 })}
          {input('bankIfsc', 'IFSC', { maxLength: 11 }, true)}
          {input('upiId', 'UPI ID', { maxLength: 100, placeholder: 'name@bank' })}
        </div>
      </FormPart>
      <FormPart title="Invoice number and terms">
        <div className="max-w-60">{input('invoicePrefix', 'Invoice prefix', { required: true, maxLength: 6 }, true, `Numbers look like ${f.invoicePrefix || 'UB'}/26-27/0001`)}</div>
        <div className="field"><label htmlFor="co-t">Invoice terms / note (optional)</label><textarea id="co-t" className="input" rows={2} maxLength={1000} value={f.invoiceTerms} onChange={set('invoiceTerms')} placeholder="e.g. Subject to Patna jurisdiction. This is a computer-generated invoice." /></div>
      </FormPart>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <div className="row end"><button className="btn" disabled={busy || !ready}>Save invoice details</button></div>
    </form>
  );
}
