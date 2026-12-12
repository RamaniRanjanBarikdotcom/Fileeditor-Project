import { optionalCursor } from '../../../common/cursor-page';
import { ConversionEventsService } from '../events/conversion-events.service';
import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Query,
  UseGuards,
  Request,
  Sse,
  MessageEvent,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { JwtAuthGuard } from '@docconv/platform-sdk';
import { ConversionsService } from './conversions.service';
import { ConversionOptions, CreateConversionRequest, OutputFormat } from '@docconv/shared-types';
import { IsEnum, IsObject, IsOptional, IsUUID } from 'class-validator';
import { Observable } from 'rxjs';
import { jobStatusStream } from './job-status-stream';

class CreateConversionDto implements CreateConversionRequest {
  @IsUUID()
  sourceFileId!: string;

  @IsEnum(OutputFormat)
  targetFormat!: OutputFormat;

  @IsOptional()
  @IsObject()
  settings?: ConversionOptions;
}

@ApiTags('conversions')
@Controller('conversions')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class ConversionsController {
  constructor(
    private readonly conversionsService: ConversionsService,
    private readonly conversionEvents: ConversionEventsService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Create a new conversion job' })
  async create(@Request() req: any, @Body() body: CreateConversionDto) {
    const result = await this.conversionsService.createConversion(
      req.user.userId,
      req.user.orgId,
      body,
    );
    return { success: true, data: result };
  }

  @Get()
  @ApiOperation({ summary: 'List conversion jobs' })
  async list(
    @Request() req: any,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
    @Query('after') after?: string,
  ) {
    const result = await this.conversionsService.listConversions(
      req.user.userId,
      req.user.orgId,
      page,
      pageSize,
      optionalCursor(after, pageSize),
    );
    return { success: true, ...result };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get status of a conversion job' })
  async getStatus(@Request() req: any, @Param('id') id: string) {
    const job = await this.conversionsService.getJobStatus(id, req.user.orgId, req.user.userId);
    return { success: true, data: job };
  }

  @Sse(':id/events')
  @ApiOperation({ summary: 'Stream conversion progress' })
  events(@Request() req: any, @Param('id') id: string): Observable<MessageEvent> {
    return jobStatusStream(
      () => this.conversionsService.getJobStatus(id, req.user.orgId, req.user.userId),
      this.conversionEvents.forJob(id),
    );
  }

  @Post(':id/download-url')
  @ApiOperation({ summary: 'Get a signed download URL for the converted output' })
  async getDownloadUrl(@Request() req: any, @Param('id') id: string) {
    const url = await this.conversionsService.getDownloadUrl(id, req.user.orgId, req.user.userId);
    return { success: true, data: { url } };
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel a queued or processing conversion job' })
  async cancel(@Request() req: any, @Param('id') id: string) {
    const result = await this.conversionsService.cancelConversion(
      id,
      req.user.orgId,
      req.user.userId,
    );
    return { success: true, data: result };
  }
}
