import { IsString } from 'class-validator';
import { Email } from './email.rules';

export class LoginDto {
  @Email()
  email: string;

  @IsString()
  password: string;
}
