import type { Response } from 'express';
import { catalogueCsv, type ShopGoods } from '@ubos/shared';
import { licensed } from '../../common/auth-for';
import { DbService } from '../../common/db.service';
import { NotFoundException } from '../../http/exceptions';
import { controller, param } from '../../http/router';
import { apiBase } from '../connected/providers';
import { asTenant, rateLimit } from '../integration-runtime';
import { galleryUrl, shopProducts } from './shop-core';

/** The product list Meta's Commerce Manager fetches (8.25). It holds only what the public gallery page shows too. */
export class CatalogueFeedController {
  constructor(private db: DbService) {}

  feed(org: string, file: string, res: Response) {
    const slug = file.replace(/\.csv$/, '');
    return asTenant(this.db, org, async (t) => {
      rateLimit(`catalogue:${t.id}`, 30);
      const off = () => new NotFoundException({ code: 'GALLERY_NOT_FOUND', message: 'This gallery is not available' });
      if (!(await licensed(this.db, 'svc.whatsapp_shop'))) throw off();
      const csv = await this.db.tenant(async (tx) => {
        const g = await tx.workspaceGallery.findFirst({ where: { slug, isActive: true } });
        if (!g) return null;
        const shop = await tx.whatsAppShop.findFirst({ where: { workspaceId: g.workspaceId }, select: { goods: true } });
        const products = await shopProducts(tx, g.workspaceId), changed = new Map(products.map((p) => [p.id, p.updatedAt.getTime()]));
        return catalogueCsv(products, { brand: g.title, goods: (shop?.goods ?? 'india') as ShopGoods, pageUrl: galleryUrl(g.slug), photoUrl: (id) => `${apiBase()}/public/gallery/${t.slug}/${g.slug}/photo/${id}?v=${changed.get(id)}` });
      });
      if (csv === null) throw off();
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      return csv;
    });
  }
}

/** Routes of CatalogueFeedController (Express). */
export const CatalogueFeedRoutes = controller({ prefix: 'public/catalogue', create: (get) => new CatalogueFeedController(get(DbService)) }, (r, c) => {
  r.get(':org/:file', {}, (req, res) => c.feed(param(req, 'org'), param(req, 'file'), res));
});
