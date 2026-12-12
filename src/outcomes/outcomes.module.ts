import { Module } from '@nestjs/common';
import { KeysModule } from '../keys/keys.module';
import { ReconciliationModule } from '../reconciliation/reconciliation.module';
import { OutcomesController } from './outcomes.controller';
import { OutcomesService } from './outcomes.service';

@Module({
  imports: [KeysModule, ReconciliationModule],
  controllers: [OutcomesController],
  providers: [OutcomesService],
  exports: [OutcomesService],
})
export class OutcomesModule {}
