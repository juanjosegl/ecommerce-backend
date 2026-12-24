import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Prisma } from '@prisma/client';

const DUPLICATED: Record<string, string> = {
  User: 'El correo ya está registrado',
  Category: 'Ya existe una categoría con ese nombre',
  Product: 'Ya existe un producto con ese nombre',
  ProductVariant: 'Ya existe una variante con ese SKU',
};

const MISSING_REFERENCE: Record<string, string> = {
  Category: 'La categoría padre no existe',
  Product: 'La categoría no existe',
};

/** Constraint violations are client errors: answer 409/400 with a reason instead of 500. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter extends BaseExceptionFilter {
  catch(
    exception: Prisma.PrismaClientKnownRequestError,
    host: ArgumentsHost,
  ): void {
    const model = String(exception.meta?.modelName);

    if (exception.code === 'P2002') {
      return super.catch(
        new ConflictException(
          DUPLICATED[model] ?? 'Ya existe un registro con esos datos',
        ),
        host,
      );
    }
    if (exception.code === 'P2003') {
      return super.catch(
        new BadRequestException(
          MISSING_REFERENCE[model] ?? 'El registro relacionado no existe',
        ),
        host,
      );
    }
    super.catch(exception, host);
  }
}
