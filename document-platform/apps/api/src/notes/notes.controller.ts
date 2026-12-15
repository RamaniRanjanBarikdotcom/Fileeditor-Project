import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { RequirePermission } from '../access/decorators';
import { RequireFeatures } from '../feature-flags/require-features.decorator';
import { currentTenant } from '../tenancy/tenant.service';
import { CreateNoteDto, UpdateNoteDto } from './notes.dto';
import { NotesService } from './notes.service';

const ok = <T>(data: T) => ({ success: true, data });

@Controller('notes')
@RequireFeatures('notesDemo')
export class NotesController {
  constructor(private readonly notes: NotesService) {}

  @RequirePermission('notes.notes.read')
  @Get()
  async list() {
    return ok(await this.notes.list(currentTenant().organizationId));
  }

  @RequirePermission('notes.notes.read')
  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.notes.get(currentTenant().organizationId, id));
  }

  @RequirePermission('notes.notes.manage')
  @Post()
  async create(@Body() dto: CreateNoteDto) {
    const { organizationId, userId } = currentTenant();
    return ok(await this.notes.create(organizationId, userId, dto));
  }

  @RequirePermission('notes.notes.manage')
  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateNoteDto) {
    return ok(await this.notes.update(currentTenant().organizationId, id, dto));
  }

  @RequirePermission('notes.notes.delete')
  @Delete(':id')
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.notes.remove(currentTenant().organizationId, id));
  }
}
