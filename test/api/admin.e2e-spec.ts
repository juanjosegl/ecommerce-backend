import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import {
  PASSWORD,
  adminToken,
  createApp,
  createProduct,
  login,
  registerCustomer,
  uid,
  variantStock,
} from './helpers';

describe('Admin API (users & inventory)', () => {
  let app: INestApplication<App>;
  let server: App;
  let admin: string;
  let customer: string;

  beforeAll(async () => {
    app = await createApp();
    server = app.getHttpServer();
    admin = await adminToken(app);
    customer = (await registerCustomer(app)).token;
  });

  afterAll(() => app.close());

  describe('Users', () => {
    it('lists users without exposing password hashes', async () => {
      const res = await request(server)
        .get('/users')
        .auth(admin, { type: 'bearer' })
        .expect(200);
      expect(res.body.length).toBeGreaterThan(0);
      for (const user of res.body) {
        expect(user).not.toHaveProperty('password');
        expect(user).not.toHaveProperty('resetPasswordToken');
      }
    });

    it('is admin-only (403 for customers)', async () => {
      await request(server)
        .get('/users')
        .auth(customer, { type: 'bearer' })
        .expect(403);
    });

    it('creates a staff admin who can then log in', async () => {
      const email = `qa.admin.${uid()}@amshop.test`;
      const res = await request(server)
        .post('/users')
        .auth(admin, { type: 'bearer' })
        .send({
          email,
          password: PASSWORD,
          firstName: 'Staff',
          lastName: 'QA',
          role: 'ADMIN',
        })
        .expect(201);
      expect(res.body.role).toBe('ADMIN');

      const token = await login(app, email, PASSWORD);
      await request(server)
        .get('/users')
        .auth(token, { type: 'bearer' })
        .expect(200);
    });

    it('promotes a customer to admin', async () => {
      const user = await registerCustomer(app);
      const res = await request(server)
        .patch(`/users/${user.id}`)
        .auth(admin, { type: 'bearer' })
        .send({ role: 'ADMIN' })
        .expect(200);
      expect(res.body.role).toBe('ADMIN');
    });

    it('marks a user inactive instead of deleting it', async () => {
      const user = await registerCustomer(app);
      const res = await request(server)
        .delete(`/users/${user.id}`)
        .auth(admin, { type: 'bearer' })
        .expect(200);
      expect(res.body.isActive).toBe(false);
    });

    it('reactivates a deactivated user, who can sign in again', async () => {
      const user = await registerCustomer(app);
      await request(server)
        .delete(`/users/${user.id}`)
        .auth(admin, { type: 'bearer' })
        .expect(200);
      const res = await request(server)
        .patch(`/users/${user.id}`)
        .auth(admin, { type: 'bearer' })
        .send({ isActive: true })
        .expect(200);
      expect(res.body.isActive).toBe(true);
      await login(app, user.email, PASSWORD);
    });

    it('[BUG-003] does not let an admin remove their own admin role', async () => {
      const email = `qa.admin.${uid()}@amshop.test`;
      const created = await request(server)
        .post('/users')
        .auth(admin, { type: 'bearer' })
        .send({
          email,
          password: PASSWORD,
          firstName: 'Staff',
          lastName: 'QA',
          role: 'ADMIN',
        })
        .expect(201);
      const self = await login(app, email, PASSWORD);

      const res = await request(server)
        .patch(`/users/${created.body.id}`)
        .auth(self, { type: 'bearer' })
        .send({ role: 'CUSTOMER' });
      expect([400, 403]).toContain(res.status);
    });

    it('[BUG-003] does not let an admin deactivate their own account', async () => {
      const email = `qa.admin.${uid()}@amshop.test`;
      const created = await request(server)
        .post('/users')
        .auth(admin, { type: 'bearer' })
        .send({
          email,
          password: PASSWORD,
          firstName: 'Staff',
          lastName: 'QA',
          role: 'ADMIN',
        })
        .expect(201);
      const self = await login(app, email, PASSWORD);

      const res = await request(server)
        .delete(`/users/${created.body.id}`)
        .auth(self, { type: 'bearer' });
      expect([400, 403]).toContain(res.status);
    });
  });

  describe('Inventory', () => {
    const move = (variantId: string, type: string, quantity: number) =>
      request(server)
        .post('/inventory/movements')
        .auth(admin, { type: 'bearer' })
        .send({ variantId, type, quantity, reason: 'Ajuste QA' });

    it('adds and removes stock and keeps an audit trail', async () => {
      const product = await createProduct(app, admin, { stock: 5 });

      await move(product.variantId, 'IN', 10).expect(201);
      await move(product.variantId, 'OUT', 3).expect(201);
      expect(await variantStock(app, product.id)).toBe(12);

      const history = await request(server)
        .get(`/inventory/movements/${product.variantId}`)
        .auth(admin, { type: 'bearer' })
        .expect(200);
      // Initial stock + the two adjustments, newest first.
      expect(history.body.map((m: { type: string }) => m.type)).toEqual([
        'OUT',
        'IN',
        'IN',
      ]);
    });

    it('rejects taking out more than is in stock (400)', async () => {
      const product = await createProduct(app, admin, { stock: 2 });
      await move(product.variantId, 'OUT', 3).expect(400);
      expect(await variantStock(app, product.id)).toBe(2);
    });

    it.each([
      ['quantity 0', 'IN', 0],
      ['a negative quantity', 'IN', -5],
      ['an unknown type', 'MOVE', 1],
    ])('rejects %s (400)', async (_label, type, quantity) => {
      const product = await createProduct(app, admin);
      await move(product.variantId, type, quantity).expect(400);
    });

    it('lists low-stock variants up to the threshold', async () => {
      const product = await createProduct(app, admin, { stock: 1 });
      const res = await request(server)
        .get('/inventory/low-stock?threshold=1')
        .auth(admin, { type: 'bearer' })
        .expect(200);
      expect(res.body.map((v: { id: string }) => v.id)).toContain(
        product.variantId,
      );
      for (const v of res.body) expect(v.stock).toBeLessThanOrEqual(1);
    });

    it('[BUG-008] answers 400 (not 500) for a non-numeric low-stock threshold', async () => {
      await request(server)
        .get('/inventory/low-stock?threshold=abc')
        .auth(admin, { type: 'bearer' })
        .expect(400);
    });

    it('is admin-only (403 for customers)', async () => {
      await request(server)
        .get('/inventory/low-stock')
        .auth(customer, { type: 'bearer' })
        .expect(403);
    });
  });
});
