import { Email } from './email.rules';
import { PersonName, StrongPassword } from './password.rules';

export class RegisterDto {
  @Email()
  email: string;

  @StrongPassword()
  password: string;

  @PersonName()
  firstName: string;

  @PersonName()
  lastName: string;
}
