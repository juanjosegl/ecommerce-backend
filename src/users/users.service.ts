import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';

const SAFE_USER_FIELDS = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  role: true,
  provider: true,
  avatar: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  async create(dto: CreateUserDto) {
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (existing) {
      throw new ConflictException('El correo ya está registrado');
    }

    const hashedPassword = await bcrypt.hash(dto.password, 10);

    return this.prisma.user.create({
      data: {
        email: dto.email,
        password: hashedPassword,
        firstName: dto.firstName,
        lastName: dto.lastName,
        role: dto.role ?? 'CUSTOMER',
        provider: 'LOCAL',
      },
      select: SAFE_USER_FIELDS,
    });
  }

  async findAll() {
    return this.prisma.user.findMany({
      select: SAFE_USER_FIELDS,
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: SAFE_USER_FIELDS,
    });

    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }

    return user;
  }

  async update(id: string, dto: UpdateUserDto, currentUserId: string) {
    if (
      id === currentUserId &&
      (dto.isActive === false || (dto.role && dto.role !== 'ADMIN'))
    ) {
      throw new ForbiddenException(
        'No puedes quitarte el rol de administrador ni desactivar tu cuenta',
      );
    }
    await this.findOne(id);

    return this.prisma.user.update({
      where: { id },
      data: dto,
      select: SAFE_USER_FIELDS,
    });
  }

  async remove(id: string, currentUserId: string) {
    return this.update(id, { isActive: false }, currentUserId);
  }
}
