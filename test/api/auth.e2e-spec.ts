import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import {
  PASSWORD,
  adminToken,
  createApp,
  login,
  registerCustomer,
  uid,
} from './helpers';

describe('Auth API', () => {
  let app: INestApplication<App>;
  let server: App;

  beforeAll(async () => {
    app = await createApp();
    server = app.getHttpServer();
  });

  afterAll(() => app.close());

  describe('GET /health', () => {
    it('reports the API and database as up', async () => {
      const res = await request(server).get('/health').expect(200);
      expect(res.body.status).toBe('ok');
    });
  });

  describe('POST /auth/register', () => {
    it('creates a customer and returns a token without the password hash', async () => {
      const email = `qa.${uid()}@amshop.test`;
      const res = await request(server)
        .post('/auth/register')
        .send({ email, password: PASSWORD, firstName: 'Ana', lastName: 'Ríos' })
        .expect(201);

      expect(res.body.accessToken).toEqual(expect.any(String));
      expect(res.body.user).toMatchObject({ email, role: 'CUSTOMER' });
      expect(res.body.user).not.toHaveProperty('password');
    });

    it('rejects an email that is already registered (409)', async () => {
      const { email } = await registerCustomer(app);
      await request(server)
        .post('/auth/register')
        .send({ email, password: PASSWORD, firstName: 'Ana', lastName: 'Ríos' })
        .expect(409);
    });

    it.each([
      ['a password without digits', { password: 'SoloLetras' }],
      ['a password shorter than 8', { password: 'Ab1' }],
      ['an invalid email', { email: 'no-es-un-correo' }],
      ['a name with digits', { firstName: 'Ana123' }],
    ])('rejects %s (400)', async (_label, override) => {
      await request(server)
        .post('/auth/register')
        .send({
          email: `qa.${uid()}@amshop.test`,
          password: PASSWORD,
          firstName: 'Ana',
          lastName: 'Ríos',
          ...override,
        })
        .expect(400);
    });

    it('rejects unknown fields such as a self-assigned role (400)', async () => {
      await request(server)
        .post('/auth/register')
        .send({
          email: `qa.${uid()}@amshop.test`,
          password: PASSWORD,
          firstName: 'Ana',
          lastName: 'Ríos',
          role: 'ADMIN',
        })
        .expect(400);
    });
  });

  describe('POST /auth/login', () => {
    it('returns a token for valid credentials', async () => {
      const { email } = await registerCustomer(app);
      const token = await login(app, email, PASSWORD);
      expect(token.split('.')).toHaveLength(3);
    });

    it('answers wrong password and unknown email with the same 401', async () => {
      const { email } = await registerCustomer(app);
      const wrongPassword = await request(server)
        .post('/auth/login')
        .send({ email, password: 'Incorrecta123' })
        .expect(401);
      const unknownEmail = await request(server)
        .post('/auth/login')
        .send({ email: `nadie.${uid()}@amshop.test`, password: PASSWORD })
        .expect(401);

      // Same message: the API must not reveal which emails exist.
      expect(wrongPassword.body.message).toBe(unknownEmail.body.message);
    });

    it('rate-limits brute force: the 6th attempt in a minute gets 429', async () => {
      process.env.THROTTLE_DISABLED = 'false';
      try {
        const email = `nadie.${uid()}@amshop.test`;
        for (let i = 0; i < 5; i++) {
          await request(server)
            .post('/auth/login')
            .send({ email, password: 'Incorrecta123' })
            .expect(401);
        }
        await request(server)
          .post('/auth/login')
          .send({ email, password: 'Incorrecta123' })
          .expect(429);
      } finally {
        process.env.THROTTLE_DISABLED = 'true';
      }
    });

    // Known defect, see docs/qa/bugs/BUG-002 in the frontend repo. Passes again once fixed.
    it.failing('[BUG-002] treats the email as case-insensitive', async () => {
      const email = `qa.${uid()}@amshop.test`;
      await registerCustomer(app, { email });
      await request(server)
        .post('/auth/login')
        .send({ email: email.toUpperCase(), password: PASSWORD })
        .expect(200);
    });

    it.failing(
      '[BUG-002] does not allow a second account for the same mailbox in other case',
      async () => {
        const email = `qa.${uid()}@amshop.test`;
        await registerCustomer(app, { email });
        await request(server)
          .post('/auth/register')
          .send({
            email: email.toUpperCase(),
            password: PASSWORD,
            firstName: 'Ana',
            lastName: 'Ríos',
          })
          .expect(409);
      },
    );

    it.failing(
      '[BUG-001] refuses to log in a user an admin deactivated',
      async () => {
        const { id, email } = await registerCustomer(app);
        const admin = await adminToken(app);
        await request(server)
          .delete(`/users/${id}`)
          .auth(admin, { type: 'bearer' })
          .expect(200);

        await request(server)
          .post('/auth/login')
          .send({ email, password: PASSWORD })
          .expect(401);
      },
    );
  });

  describe('GET/PATCH /auth/profile', () => {
    it('returns the current user for a valid token', async () => {
      const user = await registerCustomer(app);
      const res = await request(server)
        .get('/auth/profile')
        .auth(user.token, { type: 'bearer' })
        .expect(200);
      expect(res.body).toMatchObject({ id: user.id, email: user.email });
    });

    it.each([
      ['no token', undefined],
      ['a malformed token', 'abc.def.ghi'],
    ])('rejects %s (401)', async (_label, token) => {
      const req = request(server).get('/auth/profile');
      if (token) req.auth(token, { type: 'bearer' });
      await req.expect(401);
    });

    it('updates the name and trims spaces', async () => {
      const user = await registerCustomer(app);
      const res = await request(server)
        .patch('/auth/profile')
        .auth(user.token, { type: 'bearer' })
        .send({ firstName: '  Mariana  ' })
        .expect(200);
      expect(res.body.firstName).toBe('Mariana');
    });

    it('does not let a customer change their own role (400)', async () => {
      const user = await registerCustomer(app);
      await request(server)
        .patch('/auth/profile')
        .auth(user.token, { type: 'bearer' })
        .send({ role: 'ADMIN' })
        .expect(400);
    });

    it.failing(
      '[BUG-001] rejects the token of a user an admin deactivated',
      async () => {
        const user = await registerCustomer(app);
        const admin = await adminToken(app);
        await request(server)
          .delete(`/users/${user.id}`)
          .auth(admin, { type: 'bearer' })
          .expect(200);

        await request(server)
          .get('/auth/profile')
          .auth(user.token, { type: 'bearer' })
          .expect(401);
      },
    );
  });

  describe('Password recovery', () => {
    it('gives the same answer for known and unknown emails', async () => {
      const { email } = await registerCustomer(app);
      const known = await request(server)
        .post('/auth/forgot-password')
        .send({ email })
        .expect(200);
      const unknown = await request(server)
        .post('/auth/forgot-password')
        .send({ email: `nadie.${uid()}@amshop.test` })
        .expect(200);
      expect(known.body).toEqual(unknown.body);
    });

    it('rejects an invalid reset token (401)', async () => {
      await request(server)
        .post('/auth/reset-password')
        .send({ token: 'token-falso', newPassword: 'NuevaClave123' })
        .expect(401);
    });
  });
});
