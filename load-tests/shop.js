// k6 load test for the AM Shop API: catalog browsing + authenticated checkout.
//
//   k6 run load-tests/shop.js                    # smoke (default)
//   k6 run -e PROFILE=load load-tests/shop.js    # expected peak traffic
//   k6 run -e PROFILE=stress load-tests/shop.js  # find the breaking point
//
// Needs a backend started with THROTTLE_DISABLED=true (all virtual users share one IP)
// and the demo seed. See load-tests/README.md.
import http from 'k6/http';
import { check, fail, group, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { textSummary } from 'https://jslib.k6.io/k6-summary/0.1.0/index.js';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const PROFILE = __ENV.PROFILE || 'smoke';
const ADMIN_EMAIL = __ENV.ADMIN_EMAIL || 'admin@ecommerce.com';
const ADMIN_PASSWORD = __ENV.ADMIN_PASSWORD || 'CambiaEstaClave123!';
const PASSWORD = 'Carga12345';
const CUSTOMERS = 20;

// Load tests create users, products and orders: never aim them at a shared environment by accident.
if (
  !/^https?:\/\/(localhost|127\.0\.0\.1|host\.docker\.internal)(:\d+)?(\/|$)/.test(
    BASE_URL,
  ) &&
  __ENV.ALLOW_REMOTE !== 'true'
) {
  throw new Error(
    `Refusing to load-test ${BASE_URL}. Set ALLOW_REMOTE=true if you own that environment.`,
  );
}

const PROFILES = {
  smoke: {
    browse: { executor: 'constant-vus', vus: 2, duration: '30s' },
    checkout: { executor: 'constant-vus', vus: 1, duration: '30s' },
  },
  load: {
    browse: {
      executor: 'ramping-vus',
      stages: [
        { duration: '30s', target: 30 },
        { duration: '2m', target: 30 },
        { duration: '30s', target: 0 },
      ],
    },
    checkout: {
      executor: 'ramping-vus',
      stages: [
        { duration: '30s', target: 5 },
        { duration: '2m', target: 5 },
        { duration: '30s', target: 0 },
      ],
    },
  },
  stress: {
    browse: {
      executor: 'ramping-vus',
      stages: [
        { duration: '1m', target: 50 },
        { duration: '1m', target: 100 },
        { duration: '1m', target: 150 },
        { duration: '30s', target: 0 },
      ],
    },
    checkout: {
      executor: 'ramping-vus',
      stages: [
        { duration: '1m', target: 10 },
        { duration: '2m', target: 20 },
        { duration: '30s', target: 0 },
      ],
    },
  },
};

if (!PROFILES[PROFILE]) throw new Error(`Unknown PROFILE "${PROFILE}"`);

export const options = {
  scenarios: {
    browse: { ...PROFILES[PROFILE].browse, exec: 'browse' },
    checkout: { ...PROFILES[PROFILE].checkout, exec: 'checkout' },
  },
  thresholds: {
    // Service level objectives. Stress runs are expected to break them: that is the point.
    http_req_failed: ['rate<0.01'],
    'http_req_duration{scenario:browse}': ['p(95)<500'],
    'http_req_duration{name:POST /orders}': ['p(95)<1000'],
    checks: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

const ordersPlaced = new Counter('orders_placed');
const checkoutDuration = new Trend('checkout_flow_duration', true);

const json = { headers: { 'Content-Type': 'application/json' } };
const auth = (token) => ({
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  },
});

export function setup() {
  const health = http.get(`${BASE_URL}/health`);
  if (health.status !== 200)
    fail(`API not healthy at ${BASE_URL}: ${health.status}`);

  const adminLogin = http.post(
    `${BASE_URL}/auth/login`,
    JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    json,
  );
  if (adminLogin.status !== 200)
    fail(`Admin login failed: ${adminLogin.status}`);
  const adminToken = adminLogin.json('accessToken');

  // A dedicated product with deep stock, so checkouts never deplete the demo catalog.
  const tag = `${Date.now()}`;
  const categories = http.get(`${BASE_URL}/categories`).json();
  const product = http.post(
    `${BASE_URL}/products`,
    JSON.stringify({
      name: `Producto carga ${tag}`,
      categoryId: categories[0].id,
      variants: [
        {
          sku: `LOAD-${tag}`,
          attributes: { talla: 'M' },
          price: 10000,
          initialStock: 1000000,
        },
      ],
    }),
    auth(adminToken),
  );
  if (product.status !== 201)
    fail(
      `Could not create load-test product: ${product.status} ${product.body}`,
    );

  const customers = [];
  for (let i = 0; i < CUSTOMERS; i++) {
    const email = `carga.${tag}.${i}@amshop.test`;
    const res = http.post(
      `${BASE_URL}/auth/register`,
      JSON.stringify({
        email,
        password: PASSWORD,
        firstName: 'Carga',
        lastName: 'Prueba',
      }),
      json,
    );
    if (res.status !== 201) fail(`Could not register ${email}: ${res.status}`);
    customers.push(email);
  }

  const catalog = http.get(`${BASE_URL}/products?limit=100`).json();
  return {
    productIds: catalog.map((p) => p.id),
    variantId: product.json('variants.0.id'),
    customers,
  };
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];

export function browse(data) {
  group('catalog', () => {
    const list = http.get(`${BASE_URL}/products?limit=100`, {
      tags: { name: 'GET /products' },
    });
    check(list, { 'catalog 200': (r) => r.status === 200 });

    http.get(`${BASE_URL}/categories`, { tags: { name: 'GET /categories' } });
    sleep(Math.random() * 2 + 1); // reading the catalog

    const detail = http.get(`${BASE_URL}/products/${pick(data.productIds)}`, {
      tags: { name: 'GET /products/:id' },
    });
    check(detail, { 'product 200': (r) => r.status === 200 });
  });
  sleep(Math.random() * 3 + 1);
}

export function checkout(data) {
  const started = Date.now();
  const email = data.customers[(__VU - 1) % data.customers.length];

  const login = http.post(
    `${BASE_URL}/auth/login`,
    JSON.stringify({ email, password: PASSWORD }),
    { ...json, tags: { name: 'POST /auth/login' } },
  );
  if (!check(login, { 'login 200': (r) => r.status === 200 })) return;
  const token = login.json('accessToken');
  sleep(1);

  const order = http.post(
    `${BASE_URL}/orders`,
    JSON.stringify({
      items: [{ variantId: data.variantId, quantity: 1 }],
      shippingAddress: {
        fullName: 'Cliente Carga',
        phone: '3105551234',
        address: 'Calle 5 # 10-20',
        city: 'Popayán',
        department: 'Cauca',
      },
    }),
    { ...auth(token), tags: { name: 'POST /orders' } },
  );
  if (check(order, { 'order 201': (r) => r.status === 201 }))
    ordersPlaced.add(1);

  const mine = http.get(`${BASE_URL}/orders/my-orders`, {
    ...auth(token),
    tags: { name: 'GET /orders/my-orders' },
  });
  check(mine, { 'my orders 200': (r) => r.status === 200 });

  checkoutDuration.add(Date.now() - started);
  sleep(Math.random() * 3 + 2);
}

export function handleSummary(data) {
  const dir = __ENV.REPORT_DIR || 'reports/k6';
  return {
    stdout: textSummary(data, { indent: ' ', enableColors: true }),
    [`${dir}/summary-${PROFILE}.json`]: JSON.stringify(data, null, 2),
    [`${dir}/summary-${PROFILE}.txt`]: textSummary(data, {
      indent: ' ',
      enableColors: false,
    }),
  };
}
