import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import {
  TestUser,
  VALID_ADDRESS,
  adminToken,
  createApp,
  createProduct,
  registerCustomer,
  variantStock,
} from './helpers';

describe('Orders API (checkout)', () => {
  let app: INestApplication<App>;
  let server: App;
  let admin: string;
  let customer: TestUser;

  beforeAll(async () => {
    app = await createApp();
    server = app.getHttpServer();
    admin = await adminToken(app);
    customer = await registerCustomer(app);
  });

  afterAll(() => app.close());

  const placeOrder = (token: string, body: object) =>
    request(server).post('/orders').auth(token, { type: 'bearer' }).send(body);

  describe('POST /orders', () => {
    it('creates a PENDING order priced from the database and decrements stock', async () => {
      const product = await createProduct(app, admin, {
        price: 45000,
        stock: 10,
      });

      const res = await placeOrder(customer.token, {
        items: [{ variantId: product.variantId, quantity: 3 }],
        shippingAddress: VALID_ADDRESS,
      }).expect(201);

      expect(res.body.status).toBe('PENDING');
      expect(Number(res.body.totalAmount)).toBe(135000);
      expect(res.body.items).toHaveLength(1);
      expect(Number(res.body.items[0].priceAtSale)).toBe(45000);
      // Phone is normalised: spaces removed.
      expect(res.body.shippingAddress.phone).toBe('3105551234');
      expect(await variantStock(app, product.id)).toBe(7);
    });

    it('merges repeated lines of the same variant', async () => {
      const product = await createProduct(app, admin, {
        price: 1000,
        stock: 10,
      });
      const res = await placeOrder(customer.token, {
        items: [
          { variantId: product.variantId, quantity: 1 },
          { variantId: product.variantId, quantity: 2 },
        ],
      }).expect(201);

      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].quantity).toBe(3);
    });

    it('rejects a client-sent price instead of trusting it (400)', async () => {
      const product = await createProduct(app, admin);
      await placeOrder(customer.token, {
        items: [{ variantId: product.variantId, quantity: 1, price: 1 }],
      }).expect(400);
    });

    it('rejects more units than in stock and leaves stock untouched', async () => {
      const product = await createProduct(app, admin, { stock: 2 });
      const res = await placeOrder(customer.token, {
        items: [{ variantId: product.variantId, quantity: 3 }],
      }).expect(400);

      expect(res.body.message).toMatch(/Stock insuficiente/);
      expect(await variantStock(app, product.id)).toBe(2);
    });

    it('never oversells when two customers race for the last unit', async () => {
      const product = await createProduct(app, admin, { stock: 1 });
      const other = await registerCustomer(app);
      const body = { items: [{ variantId: product.variantId, quantity: 1 }] };

      const results = await Promise.all([
        placeOrder(customer.token, body),
        placeOrder(other.token, body),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
      expect(await variantStock(app, product.id)).toBe(0);
    });

    it('rejects a variant that does not exist (404)', async () => {
      await placeOrder(customer.token, {
        items: [
          { variantId: '00000000-0000-4000-8000-000000000000', quantity: 1 },
        ],
      }).expect(404);
    });

    it('rejects a product that was withdrawn from sale (400)', async () => {
      const product = await createProduct(app, admin);
      await request(server)
        .delete(`/products/${product.id}`)
        .auth(admin, { type: 'bearer' })
        .expect(200);

      await placeOrder(customer.token, {
        items: [{ variantId: product.variantId, quantity: 1 }],
      }).expect(400);
    });

    it.each([
      ['an empty cart', { items: [] }],
      [
        'quantity 0',
        {
          items: [
            { variantId: '00000000-0000-4000-8000-000000000000', quantity: 0 },
          ],
        },
      ],
      [
        'quantity above 100',
        {
          items: [
            {
              variantId: '00000000-0000-4000-8000-000000000000',
              quantity: 101,
            },
          ],
        },
      ],
      [
        'a decimal quantity',
        {
          items: [
            {
              variantId: '00000000-0000-4000-8000-000000000000',
              quantity: 1.5,
            },
          ],
        },
      ],
      [
        'a variant id that is not a UUID',
        { items: [{ variantId: 'abc', quantity: 1 }] },
      ],
    ])('rejects %s (400)', async (_label, body) => {
      await placeOrder(customer.token, body).expect(400);
    });

    it.each([
      ['a landline phone', { phone: '6025551234' }],
      ['a name with digits', { fullName: 'Laura 123' }],
      ['an address that is too short', { address: 'Cl 5' }],
    ])('rejects a shipping address with %s (400)', async (_label, override) => {
      const product = await createProduct(app, admin);
      await placeOrder(customer.token, {
        items: [{ variantId: product.variantId, quantity: 1 }],
        shippingAddress: { ...VALID_ADDRESS, ...override },
      }).expect(400);
    });

    it('requires authentication (401)', async () => {
      await request(server).post('/orders').send({ items: [] }).expect(401);
    });
  });

  describe('Reading orders', () => {
    let orderId: string;

    beforeAll(async () => {
      const product = await createProduct(app, admin);
      const res = await placeOrder(customer.token, {
        items: [{ variantId: product.variantId, quantity: 1 }],
      }).expect(201);
      orderId = res.body.id;
    });

    it('lists only the orders of the current customer, newest first', async () => {
      const res = await request(server)
        .get('/orders/my-orders')
        .auth(customer.token, { type: 'bearer' })
        .expect(200);
      expect(res.body.length).toBeGreaterThan(0);
      expect(res.body[0].id).toBe(orderId);
      expect(
        new Set(res.body.map((o: { userId: string }) => o.userId)),
      ).toEqual(new Set([customer.id]));
    });

    it("forbids reading another customer's order (403)", async () => {
      const intruder = await registerCustomer(app);
      await request(server)
        .get(`/orders/${orderId}`)
        .auth(intruder.token, { type: 'bearer' })
        .expect(403);
    });

    it('lets an admin read any order', async () => {
      await request(server)
        .get(`/orders/${orderId}`)
        .auth(admin, { type: 'bearer' })
        .expect(200);
    });

    it('forbids the full order list to customers (403)', async () => {
      await request(server)
        .get('/orders')
        .auth(customer.token, { type: 'bearer' })
        .expect(403);
    });
  });

  describe('PATCH /orders/:id/status', () => {
    const setStatus = (id: string, status: string, token = admin) =>
      request(server)
        .patch(`/orders/${id}/status`)
        .auth(token, { type: 'bearer' })
        .send({ status });

    async function newOrder(quantity = 2) {
      const product = await createProduct(app, admin, { stock: 10 });
      const res = await placeOrder(customer.token, {
        items: [{ variantId: product.variantId, quantity }],
      }).expect(201);
      return { orderId: res.body.id as string, product };
    }

    it('walks the happy path PENDING → DELIVERED', async () => {
      const { orderId } = await newOrder();
      for (const status of [
        'CONFIRMED',
        'PROCESSING',
        'SHIPPED',
        'DELIVERED',
      ]) {
        const res = await setStatus(orderId, status).expect(200);
        expect(res.body.status).toBe(status);
      }
    });

    it.each([
      ['PENDING', 'SHIPPED'],
      ['PENDING', 'DELIVERED'],
    ])('rejects skipping steps: %s → %s (400)', async (_from, to) => {
      const { orderId } = await newOrder();
      await setStatus(orderId, to).expect(400);
    });

    it('treats DELIVERED as final', async () => {
      const { orderId } = await newOrder();
      for (const status of [
        'CONFIRMED',
        'PROCESSING',
        'SHIPPED',
        'DELIVERED',
      ]) {
        await setStatus(orderId, status).expect(200);
      }
      await setStatus(orderId, 'CANCELLED').expect(400);
    });

    it('returns the units to stock when an order is cancelled', async () => {
      const { orderId, product } = await newOrder(4);
      expect(await variantStock(app, product.id)).toBe(6);

      await setStatus(orderId, 'CANCELLED').expect(200);
      expect(await variantStock(app, product.id)).toBe(10);

      // A second cancel must not restock twice.
      await setStatus(orderId, 'CANCELLED').expect(400);
      expect(await variantStock(app, product.id)).toBe(10);
    });

    it('rejects an unknown status (400)', async () => {
      const { orderId } = await newOrder();
      await setStatus(orderId, 'LOST').expect(400);
    });

    it('is admin-only (403 for the customer who owns the order)', async () => {
      const { orderId } = await newOrder();
      await setStatus(orderId, 'CANCELLED', customer.token).expect(403);
    });
  });
});
