import { Email } from './email.rules';

export class ForgotPasswordDto {
  @Email()
  email: string;
}
