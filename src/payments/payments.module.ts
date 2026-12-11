import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { KeysModule } from '../keys/keys.module';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { PaymentsRecordsService } from './payments-records.service';
import { PaystackProvider } from './providers/paystack.provider';
import { FlutterwaveProvider } from './providers/flutterwave.provider';
import { LegacyPaymentsProxyGuard } from './guards/legacy-payments-proxy.guard';

@Module({
  imports: [HttpModule, KeysModule],
  controllers: [PaymentsController],
  providers: [
    PaymentsService,
    PaymentsRecordsService,
    PaystackProvider,
    FlutterwaveProvider,
    LegacyPaymentsProxyGuard,
  ],
  exports: [PaymentsRecordsService],
})
export class PaymentsModule {}