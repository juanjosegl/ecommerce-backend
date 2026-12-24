import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import {
  TestProduct,
  adminToken,
  createApp,
  createProduct,
  registerCustomer,
  uid,
} from './helpers';

describe('Products & categories API', () => {
  let app: INestApplication<App>;
  let server: App;
  let admin: string;
  let customer: string;
  let product: TestProduct;

  beforeAll(async () => {
    app = await createApp();
    server = app.getHttpServer();
    admin = await adminToken(app);
    customer = (await registerCustomer(app)).token;
    product = await createProduct(app, admin, { price: 89900, stock: 7 });
  });

  afterAll(() => app.close());

  describe('Public catalog', () => {
    it('lists active products with category, variants and images', async () => {
      const res = await request(server).get('/products?limit=100').expect(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBeGreaterThan(0);
      for (const p of res.body) {
        expect(p.isActive).toBe(true);
        expect(p).toHaveProperty('category.name');
        expect(Array.isArray(p.variants)).toBe(true);
      }
    });

    it('filters by category', async () => {
      const res = await request(server)
        .get(`/products?categoryId=${product.categoryId}`)
        .expect(200);
      expect(res.body.map((p: { id: string }) => p.id)).toEqual([product.id]);
    });

    it.each([
      ['limit=1', 1],
      ['limit=0', 1],
      ['limit=-5', 1],
      ['page=abc&limit=2', 2],
    ])('clamps pagination (%s)', async (query, max) => {
      const res = await request(server).get(`/products?${query}`).expect(200);
      expect(res.body.length).toBeLessThanOrEqual(max);
    });

    it('returns a product by id with its price as a decimal string', async () => {
      const res = await request(server)
        .get(`/products/${product.id}`)
        .expect(200);
      expect(res.body.name).toBe(product.name);
      expect(Number(res.body.variants[0].price)).toBe(89900);
      expect(res.body.variants[0].stock).toBe(7);
    });

    it('answers 404 for a product that does not exist', async () => {
      await request(server)
        .get('/products/00000000-0000-4000-8000-000000000000')
        .expect(404);
    });

    it('lists root categories with their children', async () => {
      const res = await request(server).get('/categories').expect(200);
      const ropa = res.body.find((c: { slug: string }) => c.slug === 'ropa');
      expect(ropa.children.map((c: { slug: string }) => c.slug)).toEqual(
        expect.arrayContaining(['camisetas', 'pantalones']),
      );
    });
  });

  describe('Access control on admin endpoints', () => {
    const body = () => ({
      name: `QA ${uid()}`,
      categoryId: product.categoryId,
      variants: [{ sku: `QA-${uid()}`, attributes: {}, price: 1000 }],
    });

    it('rejects anonymous product creation (401)', async () => {
      await request(server).post('/products').send(body()).expect(401);
    });

    it('rejects product creation by a customer (403)', async () => {
      await request(server)
        .post('/products')
        .auth(customer, { type: 'bearer' })
        .send(body())
        .expect(403);
    });

    it('rejects category deletion by a customer (403)', async () => {
      await request(server)
        .delete(`/categories/${product.categoryId}`)
        .auth(customer, { type: 'bearer' })
        .expect(403);
    });
  });

  describe('Admin product management', () => {
    it('rejects a duplicated product name (409)', async () => {
      await request(server)
        .post('/products')
        .auth(admin, { type: 'bearer' })
        .send({
          name: product.name,
          categoryId: product.categoryId,
          variants: [{ sku: `QA-${uid()}`, attributes: {}, price: 1000 }],
        })
        .expect(409);
    });

    it('rejects a SKU that is already in use (409)', async () => {
      const existing = await request(server).get(`/products/${product.id}`);
      await request(server)
        .post('/products')
        .auth(admin, { type: 'bearer' })
        .send({
          name: `QA ${uid()}`,
          categoryId: product.categoryId,
          variants: [
            { sku: existing.body.variants[0].sku, attributes: {}, price: 1 },
          ],
        })
        .expect(409);
    });

    it.each([
      ['a negative price', { price: -1 }],
      ['a price sent as text', { price: '1000' }],
    ])('rejects %s (400)', async (_label, override) => {
      const variant = { sku: `QA-${uid()}`, attributes: {} };
      await request(server)
        .post('/products')
        .auth(admin, { type: 'bearer' })
        .send({
          name: `QA ${uid()}`,
          categoryId: product.categoryId,
          variants: [{ ...variant, ...override }],
        })
        .expect(400);
    });

    it('rejects a product without variants (400)', async () => {
      await request(server)
        .post('/products')
        .auth(admin, { type: 'bearer' })
        .send({
          name: `QA ${uid()}`,
          categoryId: product.categoryId,
          variants: [],
        })
        .expect(400);
    });

    it('shows a price change right away (cache is invalidated)', async () => {
      const own = await createProduct(app, admin, { price: 10000 });
      await request(server).get(`/products/${own.id}`).expect(200); // warm the cache
      await request(server)
        .patch(`/products/variants/${own.variantId}`)
        .auth(admin, { type: 'bearer' })
        .send({ price: 12500 })
        .expect(200);

      const res = await request(server).get(`/products/${own.id}`).expect(200);
      expect(Number(res.body.variants[0].price)).toBe(12500);
    });

    it('soft-deletes a product: it disappears from the catalog', async () => {
      const own = await createProduct(app, admin);
      await request(server)
        .delete(`/products/${own.id}`)
        .auth(admin, { type: 'bearer' })
        .expect(200);

      const res = await request(server)
        .get(`/products?categoryId=${own.categoryId}`)
        .expect(200);
      expect(res.body).toHaveLength(0);
    });

    it('[BUG-009] does not serve a deleted product on the public detail endpoint', async () => {
      const own = await createProduct(app, admin);
      await request(server)
        .delete(`/products/${own.id}`)
        .auth(admin, { type: 'bearer' })
        .expect(200);

      await request(server).get(`/products/${own.id}`).expect(404);
    });

    it('[BUG-009] still lets an admin (and only an admin) read a deleted product', async () => {
      const own = await createProduct(app, admin);
      await request(server)
        .delete(`/products/${own.id}`)
        .auth(admin, { type: 'bearer' })
        .expect(200);

      const res = await request(server)
        .get(`/products/admin/${own.id}`)
        .auth(admin, { type: 'bearer' })
        .expect(200);
      expect(res.body.isActive).toBe(false);
      await request(server).get(`/products/admin/${own.id}`).expect(401);
    });

    it('[BUG-009] hides deactivated variants from the public detail endpoint', async () => {
      const own = await createProduct(app, admin);
      await request(server)
        .patch(`/products/variants/${own.variantId}`)
        .auth(admin, { type: 'bearer' })
        .send({ isActive: false })
        .expect(200);

      const res = await request(server).get(`/products/${own.id}`).expect(200);
      expect(res.body.variants).toHaveLength(0);
    });

    it('[BUG-005] answers 409 when renaming a product to an existing name', async () => {
      const other = await createProduct(app, admin);
      await request(server)
        .patch(`/products/${other.id}`)
        .auth(admin, { type: 'bearer' })
        .send({ name: product.name })
        .expect(409);
    });

    it('[BUG-006] answers 400/404 for a category that does not exist', async () => {
      const res = await request(server)
        .post('/products')
        .auth(admin, { type: 'bearer' })
        .send({
          name: `QA ${uid()}`,
          categoryId: '00000000-0000-4000-8000-000000000000',
          variants: [{ sku: `QA-${uid()}`, attributes: {}, price: 1000 }],
        });
      expect([400, 404]).toContain(res.status);
    });
  });

  describe('Admin category management', () => {
    it('creates a subcategory and shows it under its parent', async () => {
      const parent = await request(server)
        .post('/categories')
        .auth(admin, { type: 'bearer' })
        .send({ name: `QA Padre ${uid()}` })
        .expect(201);
      await request(server)
        .post('/categories')
        .auth(admin, { type: 'bearer' })
        .send({ name: `QA Hija ${uid()}`, parentId: parent.body.id })
        .expect(201);

      const res = await request(server)
        .get(`/categories/${parent.body.id}`)
        .expect(200);
      expect(res.body.children).toHaveLength(1);
    });

    it('rejects a duplicated category name (409)', async () => {
      const name = `QA Cat ${uid()}`;
      await request(server)
        .post('/categories')
        .auth(admin, { type: 'bearer' })
        .send({ name })
        .expect(201);
      await request(server)
        .post('/categories')
        .auth(admin, { type: 'bearer' })
        .send({ name })
        .expect(409);
    });

    it('[BUG-005] answers 409 when renaming a category to an existing name', async () => {
      const own = await createProduct(app, admin);
      const taken = await request(server)
        .get(`/categories/${product.categoryId}`)
        .expect(200);
      await request(server)
        .patch(`/categories/${own.categoryId}`)
        .auth(admin, { type: 'bearer' })
        .send({ name: taken.body.name })
        .expect(409);
    });

    it('[BUG-006] answers 400 for a parent category that does not exist', async () => {
      await request(server)
        .post('/categories')
        .auth(admin, { type: 'bearer' })
        .send({ name: `QA ${uid()}`, parentId: 'nope' })
        .expect(400);
    });

    it('[BUG-007] answers 409 when deleting a category that still has subcategories', async () => {
      const parent = await request(server)
        .post('/categories')
        .auth(admin, { type: 'bearer' })
        .send({ name: `QA Padre ${uid()}` })
        .expect(201);
      await request(server)
        .post('/categories')
        .auth(admin, { type: 'bearer' })
        .send({ name: `QA Hija ${uid()}`, parentId: parent.body.id })
        .expect(201);
      await request(server)
        .delete(`/categories/${parent.body.id}`)
        .auth(admin, { type: 'bearer' })
        .expect(409);
    });

    it('[BUG-007] answers 409 when deleting a category that still has products', async () => {
      await request(server)
        .delete(`/categories/${product.categoryId}`)
        .auth(admin, { type: 'bearer' })
        .expect(409);
    });
  });
});
