// Runs before any test module is loaded. Values set here win over .env, because
// ConfigModule and Prisma never overwrite a variable that already exists.
const defaults: Record<string, string> = {
  DATABASE_URL:
    'postgresql://ecommerce_user:ecommerce_pass@localhost:5432/ecommerce_test',
  REDIS_HOST: 'localhost',
  REDIS_PORT: '6379',
  JWT_SECRET: 'api-tests-secret',
  THROTTLE_DISABLED: 'true',
  // Third-party SDKs refuse to boot without keys; the tests stub every outbound call.
  RESEND_API_KEY: 're_test_dummy',
  GOOGLE_CLIENT_ID: 'test-client-id',
  GOOGLE_CLIENT_SECRET: 'test-client-secret',
  GOOGLE_CALLBACK_URL: 'http://localhost:3000/auth/google/callback',
};
for (const [key, value] of Object.entries(defaults)) {
  process.env[key] ??= value;
}

// The API tests write users, products and orders: never point them at a shared database.
const dbHost = new URL(process.env.DATABASE_URL!).hostname;
if (!['localhost', '127.0.0.1', 'postgres'].includes(dbHost)) {
  throw new Error(
    `API tests refuse to run against "${dbHost}". Use a local database (docker compose up -d).`,
  );
}
