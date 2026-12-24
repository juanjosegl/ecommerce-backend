import {
  BadRequestException,
  Controller,
  DefaultValuePipe,
  ParseIntPipe,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { InventoryService } from './inventory.service';
import { CreateMovementDto } from './dto/create-movement.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@Controller('inventory')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class InventoryController {
  constructor(private inventoryService: InventoryService) {}

  @Post('movements')
  createMovement(
    @Body() dto: CreateMovementDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.inventoryService.createMovement(dto, user.id);
  }

  @Get('movements/:variantId')
  findMovements(@Param('variantId') variantId: string) {
    return this.inventoryService.findMovementsByVariant(variantId);
  }

  @Get('low-stock')
  getLowStock(
    @Query('threshold', new DefaultValuePipe(5), ParseIntPipe)
    threshold: number,
  ) {
    // The column is a 32-bit integer: a larger number would fail in the database.
    if (threshold < 0 || threshold > 2147483647) {
      throw new BadRequestException(
        'threshold debe ser un número entero mayor o igual a 0',
      );
    }
    return this.inventoryService.getLowStockVariants(threshold);
  }
}
