import { Global, Module } from '@nestjs/common';
import { ConversionEventsService } from './conversion-events.service';

@Global()
@Module({
  providers: [ConversionEventsService],
  exports: [ConversionEventsService],
})
export class EventsModule {}
