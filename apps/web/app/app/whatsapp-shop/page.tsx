'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { FeedGap } from '@ubos/shared';
import { useShell } from '@/components/AppShell';
import { CopyLink } from '@/components/memberships/CopyLink';
import { PickWorkspace } from '@/components/PickWorkspace';
import { Badge, Button, Card, DataTable, Field, Input, Message, PageHeader, Select, Stat, StatRow } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { useApi } from '@/lib/query';
import { WA_SHOP, type ShopSettings } from '@/lib/whatsapp-shop';

const GAP: Record<FeedGap, string> = { hidden: 'Not in the gallery', no_photo: 'Needs a photo', photo_kind: 'Photo must be JPG or PNG', no_price: 'Needs a price' };
const blank = { catalogId: '', payConfig: '', goods: 'india' as ShopSettings['goods'], autoReply: true };

/** Sets up the shop inside WhatsApp (8.25). */
export default function WhatsAppShopPage() {
  const { me, version } = useShell();
  const d = useApi<ShopSettings>(WA_SHOP, { deps: [version] });
  const s = d.data;
  const [f, setF] = useState(blank);
  const [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (s) setF({ catalogId: s.catalogId, payConfig: s.payConfig, goods: s.goods, autoReply: s.autoReply }); }, [s]);
  const run = async (job: () => Promise<unknown>, ok: string) => { setBusy(true); setMsg(null); try { await job(); setMsg({ kind: 'notice', text: ok }); d.refetch(); } catch (x) { setMsg({ kind: 'error', text: errorText(x) }); } finally { setBusy(false); } };
  const ready = s?.products.filter((p) => !p.gap).length ?? 0;
  const head = <PageHeader title={t('WhatsApp shop')} note={t('Customers see your products in WhatsApp, send an order from the chat and pay the bill there.')} />;
  if (s && !s.line) return <>{head}<PickWorkspace text={t('Choose the business line whose gallery is the shop.')} /></>;
  return (
    <>
      {head}
      <Message kind="error">{d.error?.message}</Message>
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      {s && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {!s.connected && <Card title={t('Connect WhatsApp')}><p className="m-0">{t('Connect your WhatsApp Cloud API number first.')}</p><div><Link className="btn" href="/app/integrations">{t('Open Integrations')}</Link></div></Card>}
          <StatRow>
            <Stat label={t('Products ready for WhatsApp')} value={`${ready} / ${s.products.length}`} />
            <Stat label={t('Orders waiting')} value={s.newOrders} />
            <Stat label={t('Orders from WhatsApp')} value={s.allOrders} />
          </StatRow>
          {s.elsewhere && <Message kind="error">{t('New WhatsApp chats go to another business line than this shop. Choose the same one under Integrations → WhatsApp, or move the shop.')}</Message>}
          {s.saved && s.canSetUp && me.currentWorkspaceId && s.line && me.currentWorkspaceId !== s.line.id && (
            <div className="flex flex-wrap items-center gap-2 text-sm">{t('The shop belongs to {name}.', { name: s.line.name })}<Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => api(`${WA_SHOP}/move`, { method: 'POST', body: {} }), t('Shop moved.'))}>{t('Move it to this business line')}</Button></div>
          )}
          <Card title={t('1. Give Meta your products')}>
            {s.gallery?.isActive ? (
              <>
                <p className="m-0">{t('In Meta Commerce Manager make a catalogue, choose Data feed → Scheduled feed, and paste this link. Meta then takes new prices and photos from UBOS every day.')}</p>
                <div className="flex flex-wrap items-center gap-2"><code className="min-w-0 max-w-full break-all text-sm">{s.gallery.feedUrl}</code><CopyLink url={s.gallery.feedUrl} label={t('Copy the link')} /></div>
                <p className="m-0 text-sm text-muted-foreground">{t('Then connect the catalogue to your WhatsApp number in WhatsApp Manager. Photos should be at least 500 × 500 pixels. Prices include GST.')}</p>
              </>
            ) : <p className="m-0">{t('The shop shows the products of your gallery. Switch the gallery on first.')} <Link href="/app/gallery">{t('Open the gallery')}</Link></p>}
          </Card>
          <Card title={t('2. Connect the shop')}>
            <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void run(() => api(WA_SHOP, { method: 'PUT', body: f }), t('Saved.')); }}>
              <fieldset disabled={!s.canSetUp || busy} className="m-0 grid gap-3 border-0 p-0 sm:grid-cols-2">
                <Field label={t('Catalogue ID')} hint={t('A number, in Commerce Manager under Settings. Without it, products go as a price list.')}><Input inputMode="numeric" maxLength={25} value={f.catalogId} onChange={(e) => setF({ ...f, catalogId: e.target.value.replace(/\D/g, '') })} /></Field>
                <Field label={t('Payment configuration name')} hint={t('From WhatsApp Manager → Payment configurations, linked to your Razorpay. Without it, a Razorpay link is sent.')}><Input maxLength={60} value={f.payConfig} onChange={(e) => setF({ ...f, payConfig: e.target.value })} /></Field>
                <Field label={t('What you sell')} hint={t('Meta must be told where goods come from.')}><Select value={f.goods} onChange={(e) => setF({ ...f, goods: e.target.value as typeof f.goods })} options={[['india', t('Goods made in India')], ['service', t('Services or digital products')], ['other', t('Also goods made abroad')]]} /></Field>
                <label className="flex items-center gap-2 self-center text-sm"><input type="checkbox" checked={f.autoReply} onChange={(e) => setF({ ...f, autoReply: e.target.checked })} />{t('Thank the customer when an order arrives')}</label>
              </fieldset>
              {f.goods === 'other' && <p className="m-0 text-sm text-muted-foreground">{t('For goods made abroad, fill country and importer in Commerce Manager yourself. Payment goes with a Razorpay link.')}</p>}
              {!s.razorpay && <p className="m-0 text-sm text-muted-foreground">{t('Razorpay is not connected in UBOS yet, so payment links cannot be sent.')} <Link href="/app/integrations">{t('Open Integrations')}</Link></p>}
              {s.canSetUp && <div><Button type="submit" disabled={busy}>{t('Save')}</Button></div>}
            </form>
          </Card>
          <Card title={t('Products')} actions={<Link href="/app/gallery">{t('Open the gallery')}</Link>}>
            <DataTable rows={s.products} rowKey={(p) => p.id} empty={t('No products yet.')} columns={[
              { key: 'name', label: t('Product'), render: (p) => <>{p.name}{p.category && <div className="text-xs text-muted-foreground">{p.category}</div>}</> },
              { key: 'price', label: t('Price with GST'), align: 'right', render: (p) => inr(p.pricePaise, 2) },
              { key: 'gap', label: t('In WhatsApp'), render: (p) => (p.gap ? <Badge tone={p.gap === 'hidden' ? 'grey' : 'warn'}>{t(GAP[p.gap])}</Badge> : <Badge tone="ok">{t('Ready')}</Badge>) },
            ]} />
          </Card>
          <p className="m-0 text-sm text-muted-foreground">{t('Orders appear in the inbox, inside the customer’s chat.')} <Link href="/app/inbox">{t('Open the inbox')}</Link></p>
        </div>
      )}
    </>
  );
}
