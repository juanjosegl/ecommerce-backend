import { applyDecorators } from '@nestjs/common';
import { IsEmail } from 'class-validator';
import { Transform } from 'class-transformer';

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** Email address: trimmed and lowercased, so one mailbox is always one account. */
export const Email = () =>
  applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? normalizeEmail(value) : value,
    ),
    IsEmail(),
  );
