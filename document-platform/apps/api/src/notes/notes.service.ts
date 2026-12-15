import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { CreateNoteDto, UpdateNoteDto } from './notes.dto';

const summary = { id: true, title: true, body: true, createdByUserId: true, createdAt: true, updatedAt: true } as const;

/** Every query is scoped to the active workspace; another workspace's note is a 404. */
@Injectable()
export class NotesService {
  constructor(private readonly prisma: PrismaService) {}

  list(organizationId: string) {
    return this.prisma.note.findMany({
      where: { organizationId }, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: 200, select: summary,
    });
  }

  async get(organizationId: string, id: string) {
    const note = await this.prisma.note.findFirst({ where: { id, organizationId }, select: summary });
    if (!note) throw new NotFoundException('Note not found');
    return note;
  }

  create(organizationId: string, userId: string, dto: CreateNoteDto) {
    return this.prisma.note.create({
      data: { organizationId, createdByUserId: userId, title: dto.title.trim(), body: dto.body ?? '' },
      select: summary,
    });
  }

  async update(organizationId: string, id: string, dto: UpdateNoteDto) {
    await this.get(organizationId, id);
    return this.prisma.note.update({
      where: { id },
      data: { ...(dto.title !== undefined ? { title: dto.title.trim() } : {}), ...(dto.body !== undefined ? { body: dto.body } : {}) },
      select: summary,
    });
  }

  async remove(organizationId: string, id: string) {
    const { count } = await this.prisma.note.deleteMany({ where: { id, organizationId } });
    if (!count) throw new NotFoundException('Note not found');
    return { id };
  }
}
