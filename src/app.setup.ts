import { INestApplication, ValidationPipe } from '@nestjs/common';

/** Global config shared by main.ts and the API tests, so tests hit the same pipeline as production. */
export function configureApp(app: INestApplication) {
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

  app.enableCors({
    origin: process.env.FRONTEND_URL ?? 'http://localhost:3001',
    credentials: true,
  });
}
