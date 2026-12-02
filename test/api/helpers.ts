import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { EmailService } from '../../src/email/email.service';

/** Seeded by prisma/seed.ts; the CI job runs the seed before the tests. */
export const SEED_ADMIN = {
  email: 'admin@ecommerce.com',
  password: 'CambiaEstaClave123!',
};

export const PASSWORD = 'Prueba1234';

export const VALID_ADDRESS = {
  fullName: 'Laura Gómez',
  phone: '310 555 1234',
  address: 'Calle 5 # 10-20',
  city: 'Popayán',
  department: 'Cauca',
};

/** Short unique tag so every run creates its own data and never collides with older runs. */
export const uid = () => randomUUID().slice(0, 8);

export async function createApp(): Promise<INestApplication<App>> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    // No real emails from tests: every send is a no-op.
    .overrideProvider(EmailService)
    .useValue({
      sendWelcomeEmail: jest.fn(),
      sendOrderConfirmationEmail: jest.fn(),
      sendPasswordResetEmail: jest.fn(),
      sendLowStockAlert: jest.fn(),
    })
    .compile();

  const app = moduleRef.createNestApplication<INestApplication<App>>();
  configureApp(app);
  await app.init();
  return app;
}

export interface TestUser {
  id: string;
  email: string;
  token: string;
}

export async function registerCustomer(
  app: INestApplication<App>,
  overrides: Partial<{ email: string; firstName: string }> = {},
): Promise<TestUser> {
  const email = overrides.email ?? `qa.${uid()}@amshop.test`;
  const res = await request(app.getHttpServer())
    .post('/auth/register')
    .send({
      email,
      password: PASSWORD,
      firstName: overrides.firstName ?? 'Cliente',
      lastName: 'Prueba',
    })
    .expect(201);
  return { id: res.body.user.id, email, token: res.body.accessToken };
}

export async function login(
  app: INestApplication<App>,
  email: string,
  password: string,
): Promise<string> {
  const res = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ email, password })
    .expect(200);
  return res.body.accessToken;
}

export const adminToken = (app: INestApplication<App>) =>
  login(app, SEED_ADMIN.email, SEED_ADMIN.password);

export interface TestProduct {
  id: string;
  name: string;
  categoryId: string;
  variantId: string;
  price: number;
  stock: number;
}

/** Creates an isolated category + product with one variant, so tests own their stock. */
export async function createProduct(
  app: INestApplication<App>,
  token: string,
  { price = 50000, stock = 10 } = {},
): Promise<TestProduct> {
  const tag = uid();
  const server = app.getHttpServer();
  const category = await request(server)
    .post('/categories')
    .auth(token, { type: 'bearer' })
    .send({ name: `QA Categoria ${tag}` })
    .expect(201);

  const name = `QA Producto ${tag}`;
  const product = await request(server)
    .post('/products')
    .auth(token, { type: 'bearer' })
    .send({
      name,
      categoryId: category.body.id,
      variants: [
        {
          sku: `QA-${tag}`,
          attributes: { talla: 'M', color: 'Negro' },
          price,
          initialStock: stock,
        },
      ],
    })
    .expect(201);

  return {
    id: product.body.id,
    name,
    categoryId: category.body.id,
    variantId: product.body.variants[0].id,
    price,
    stock,
  };
}

export async function variantStock(
  app: INestApplication<App>,
  productId: string,
): Promise<number> {
  const res = await request(app.getHttpServer())
    .get(`/products/${productId}`)
    .expect(200);
  return res.body.variants[0].stock;
}
