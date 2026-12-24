import { IsBoolean, IsOptional } from 'class-validator';
import { PartialType, OmitType } from '@nestjs/mapped-types';
import { CreateUserDto } from './create-user.dto';

export class UpdateUserDto extends PartialType(
  OmitType(CreateUserDto, ['password'] as const),
) {
  /** true reactivates a deactivated account. */
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
