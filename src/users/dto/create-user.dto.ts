import { IsIn, IsOptional } from 'class-validator';
import { Email } from '../../auth/dto/email.rules';
import { PersonName, StrongPassword } from '../../auth/dto/password.rules';

export class CreateUserDto {
  @Email()
  email: string;

  @StrongPassword()
  password: string;

  @PersonName()
  firstName: string;

  @PersonName()
  lastName: string;

  @IsIn(['ADMIN', 'CUSTOMER'])
  @IsOptional()
  role?: 'ADMIN' | 'CUSTOMER';
}
